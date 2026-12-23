// Unit convex chamfered board geometry. One indexed mesh is shared by all tiles.
// Faces use flat normals to give real specular edge highlights, not painted borders.
export function chamferedBoardBox() {
  const ring=[[-.42,-.5],[.42,-.5],[.5,-.42],[.5,.42],[.42,.5],[-.42,.5],[-.5,.42],[-.5,-.42]];
  const points=(y,s)=>ring.map(([x,z])=>[x*s,y,z*s]);
  const rings=[points(-.5,.88),points(-.32,1),points(.32,1),points(.5,.88)];
  const positions=[],normals=[],uvs=[],indices=[];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const sub=(a,b)=>a.map((v,i)=>v-b[i]);
  const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
  function face(vertices) {
    let n=cross(sub(vertices[1],vertices[0]),sub(vertices[2],vertices[0]));
    const center=vertices.reduce((a,v)=>a.map((x,i)=>x+v[i]/vertices.length),[0,0,0]);
    if(dot(n,center)<0){vertices=vertices.slice().reverse();n=n.map(x=>-x);}
    const len=Math.hypot(...n);n=n.map(x=>x/len);
    const begin=positions.length/3;
    for(const v of vertices){positions.push(...v);normals.push(...n);uvs.push(v[0]+.5,v[2]+.5);}
    for(let i=1;i<vertices.length-1;i++)indices.push(begin,begin+i,begin+i+1);
  }
  face(rings[0]);face(rings[3]);
  for(let j=0;j<3;j++)for(let i=0;i<8;i++){const k=(i+1)%8;face([rings[j][i],rings[j][k],rings[j+1][k],rings[j+1][i]]);}
  return {positions,normals,uvs,indices};
}
export function chooseOpticalLights(level,state) {
  // Gameplay rule outputs are read only. Local render lights don't feed gameplay or saves.
  const result=[];
  for(const s of level.sources)result.push({at:s,color:s.color,kind:'source'});
  for(const r of level.receivers)if(((state.received[r.id]||0)&r.mask)===r.mask)
    result.push({at:r,color:r.mask,kind:'received'});
  // Deterministic bounded budget: no light per ray segment.
  return result.slice(0,4);
}

// Static per-material batches, spatially chunked so native local-light bounds
// remain reasonably tight. Bake positions and inverse-transpose normals using
// the same tile dimensions as the individual renderer path.
export function buildTileBatches(width,height,chunkSize=3) {
  for(const v of [width,height,chunkSize])if(!Number.isInteger(v)||v<1||v>256)throw new RangeError('invalid board batch size');
  const base=chamferedBoardBox(),vcount=base.positions.length/3,sx=.94,sy=.25,sz=.94;
  // Match native geometry input precision before baking transform.
  const p=Float32Array.from(base.positions),n=Float32Array.from(base.normals),u=Float32Array.from(base.uvs);
  const groups=new Map();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const parity=(x+y)%2,cx=Math.floor(x/chunkSize),cy=Math.floor(y/chunkSize);
    // Split very large chunks before crossing 16-bit index limits.
    let key=cx+','+cy+','+parity,g=groups.get(key);
    if(g&&g.positions.length/3+vcount>65535){
      let part=0;while(groups.has(key+'#'+part)&&groups.get(key+'#'+part).positions.length/3+vcount>65535)part++;
      key=key+'#'+part;g=groups.get(key);
    }
    if(!g){g={id:key,parity,cells:[],positions:[],normals:[],uvs:[],indices:[]};groups.set(key,g);}
    const tx=x-(width-1)/2,tz=y-(height-1)/2,ty=-.13,offset=g.positions.length/3;
    g.cells.push({x,y});
    for(let i=0;i<p.length;i+=3){
      g.positions.push(Math.fround(Math.fround(p[i]*Math.fround(sx))+Math.fround(tx)),
        Math.fround(Math.fround(p[i+1]*Math.fround(sy))+Math.fround(ty)),
        Math.fround(Math.fround(p[i+2]*Math.fround(sz))+Math.fround(tz)));
      // The standard shader normalizes the world inverse-transpose normal.
      // Keep transformed magnitude until interpolation, to preserve the baseline.
      g.normals.push(Math.fround(n[i]/Math.fround(sx)),Math.fround(n[i+1]/Math.fround(sy)),Math.fround(n[i+2]/Math.fround(sz)));
    }
    g.uvs.push(...u);for(const index of base.indices)g.indices.push(offset+index);
  }
  return [...groups.values()];
}
