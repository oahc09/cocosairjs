/* WAVE */
void main(){
 vec4 world=cc_matWorld*vec4(a_position,1.0);vec3 f=waterField(world.xz);
 world.y+=f.x;waterPosition=world.xyz;waterNormal=normalize(vec3(-f.y,1.,-f.z));
 reflectedClip=reflectionVP*world;refractedClip=refractionVP*world;
 gl_Position=cc_matViewProj*world;
}
