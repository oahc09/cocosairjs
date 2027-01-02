void main(){vec4 world=cc_matWorld*vec4(a_position,1.);p=world.xyz;lightClip=causticVP*world;gl_Position=cc_matViewProj*world;}
