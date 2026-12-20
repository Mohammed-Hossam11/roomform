import { Color, Group, Mesh, MeshStandardMaterial, Object3D, type Material, type Scene } from 'three'

function exportTree(scene: Scene, materials: boolean) {
  const root = new Group()
  const neutral = new MeshStandardMaterial({ color:'#d4d6d8' })
  const owned = new Set<MeshStandardMaterial>([neutral])
  const fallback = new Map<object, MeshStandardMaterial>()
  const copy = (o: Object3D): Object3D | null => {
    if (!o.visible || o.type.endsWith('Light') || o.type.endsWith('Camera')) return null
    const node = o instanceof Mesh ? new Mesh(o.geometry, Array.isArray(o.material)?o.material.map(material):material(o.material)) : new Group()
    node.name=o.name;node.position.copy(o.position);node.quaternion.copy(o.quaternion);node.scale.copy(o.scale)
    for (const child of o.children) { const cloned=copy(child);if(cloned)node.add(cloned) }
    return node instanceof Mesh||node.children.length?node:null
  }
  function material(raw: Material) {
    const source=raw as MeshStandardMaterial
    if (!materials) return neutral
    if (source.isMeshStandardMaterial && !source.onBeforeCompile.toString().includes('reflector')) return source
    let value=fallback.get(source)
    if (!value) { value=new MeshStandardMaterial({color:source.color instanceof Color?source.color:'#aab6bf',roughness:.55}); fallback.set(source,value); owned.add(value) }
    return value
  }
  for (const child of scene.children) { const cloned=copy(child);if(cloned)root.add(cloned) }
  root.updateMatrixWorld(true)
  return {root,dispose:()=>owned.forEach(m=>m.dispose())}
}

export async function encodeModel(scene: Scene, format: 'glb'|'gltf'|'usdz'|'obj', materials:boolean): Promise<{ blob:Blob; ext:string }> {
  const {root,dispose}=exportTree(scene,materials)
  if (!root.children.length) { dispose(); throw new Error('The export scope has no model geometry.') }
  try {
    if (format==='usdz') {
      const { USDZExporter }=await import('three/addons/exporters/USDZExporter.js')
      const bytes=await new USDZExporter().parseAsync(root,{quickLookCompatible:true})
      return {blob:new Blob([bytes.slice().buffer],{type:'model/vnd.usdz+zip'}),ext:'usdz'}
    }
    if (format==='obj') {
      const [{OBJExporter},{zipSync,strToU8}]=await Promise.all([import('three/addons/exporters/OBJExporter.js'),import('three/addons/libs/fflate.module.js')])
      const names=new Map<object,MeshStandardMaterial>(), mtl:string[]=[]
      root.traverse(o=>{
        if (!(o instanceof Mesh)) return
        const named=(raw:Material)=>{
          const m=raw as MeshStandardMaterial
          const existing=names.get(m);if(existing)return existing
          const c=m.clone(); c.name='Material_'+names.size; names.set(m,c)
          mtl.push('newmtl '+c.name+'\nKd '+[c.color.r,c.color.g,c.color.b].join(' ')+'\nd '+c.opacity+'\nillum 2\n')
          return c
        }
        o.material=Array.isArray(o.material)?o.material.map(named):named(o.material)
      })
      try {
        const obj='mtllib room.mtl\n'+new OBJExporter().parse(root)
        const zip=zipSync({'room.obj':strToU8(obj),'room.mtl':strToU8(mtl.join('\n'))})
        return {blob:new Blob([zip.slice().buffer],{type:'application/zip'}),ext:'zip'}
      } finally { names.forEach(m=>m.dispose()) }
    }
    const { GLTFExporter }=await import('three/addons/exporters/GLTFExporter.js')
    const result=await new GLTFExporter().parseAsync(root,{binary:format==='glb',maxTextureSize:1024})
    return {blob:new Blob([result instanceof ArrayBuffer?result:JSON.stringify(result)],{type:format==='glb'?'model/gltf-binary':'model/gltf+json'}),ext:format}
  } finally { dispose() }
}
