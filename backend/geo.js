// Boundary validation: input is [{lat,lng}] or GeoJSON Polygon. Returns GeoJSON Polygon ([lng,lat]) or throws.
function toPolygon(b){
  let ring;
  if(b&&b.type==='Polygon')ring=b.coordinates[0];
  else if(Array.isArray(b))ring=b.map(p=>[Number(p.lng),Number(p.lat)]);
  else throw new Error('boundary must be a list of {lat,lng} points or a GeoJSON Polygon');
  ring=ring.map(p=>p.map(Number));
  for(const [lng,lat] of ring){
    if(!Number.isFinite(lat)||lat<-90||lat>90)throw new Error('Latitude must be between -90 and 90');
    if(!Number.isFinite(lng)||lng<-180||lng>180)throw new Error('Longitude must be between -180 and 180');}
  const f=ring[0],l=ring[ring.length-1];
  if(ring.length>1&&f[0]===l[0]&&f[1]===l[1])ring=ring.slice(0,-1);
  const uniq=new Set(ring.map(p=>p.join(',')));
  if(uniq.size<3||ring.length!==uniq.size)throw new Error('Boundary needs at least 3 distinct points with no repeats');
  const n=ring.length;
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    if(j===i+1||(i===0&&j===n-1))continue;
    const a=ring[i],b=ring[(i+1)%n],c=ring[j],d=ring[(j+1)%n];
    if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)throw new Error('Boundary is self-intersecting');}
  let s=0;for(let i=0;i<n;i++){const p=ring[i],q=ring[(i+1)%n];s+=p[0]*q[1]-q[0]*p[1];}
  if(Math.abs(s)<1e-14)throw new Error('Boundary points are collinear (zero area)');
  return {type:'Polygon',coordinates:[[...ring,ring[0]]]};
}
// Approx. polygon area in acres (equirectangular projection, fine for plot sizes)
function areaAcres(poly){
  const r=poly.coordinates[0],lat0=r[0][1]*Math.PI/180,R=6371008.8;
  const pts=r.map(([x,y])=>[R*x*Math.PI/180*Math.cos(lat0),R*y*Math.PI/180]);
  let s=0;for(let i=0;i<pts.length-1;i++)s+=pts[i][0]*pts[i+1][1]-pts[i+1][0]*pts[i][1];
  return Math.abs(s)/2/4046.8564224;
}
module.exports={toPolygon,areaAcres};
