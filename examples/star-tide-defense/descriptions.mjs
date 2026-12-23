const weaponMode={
 bolt:['Aimed single projectile','自动瞄准单发星芒'],spread:['Fan-shaped projectile volley','扇形弹幕'],pierce:['Piercing high-speed needle','高速穿透星针'],
 ring:['Close-range ring damages enemies','近身圆环伤害'],chain:['Links several nearby enemies','链接多个近邻目标'],pulse:['Area pulse damages and slows','范围脉冲，伤害并减速'],
 orbit:['Orbiting satellites strike nearby foes','环绕卫星打击近邻'],trap:['Delayed proximity trap','延时接近触发陷阱'],beam:['Straight beam hits multiple foes','直线光束命中多目标'],
 return:['Returning projectile pierces several targets','回旋星芒穿透多个目标'],burst:['Multi-projectile burst','多星芒爆发'],slow:['Projectile slows the target','命中减速目标']};
const passiveText={damage:['Damage','伤害','%'],cooldown:['Cooldown reduction','冷却缩减','%'],speed:['Move speed','移动速度','%'],maxHp:['Maximum hull','生命上限',''],armor:['Damage reduction','固定减伤',''],magnet:['Pickup radius','拾取半径',''],regen:['Hull regeneration per second','每秒生命恢复',''],area:['Effect range','效果范围','%'],projectile:['Extra projectiles / targets','额外弹体 / 目标',''],xp:['Experience gain','经验收益','%'],pierce:['Extra penetration','额外穿透次数',''],dash:['Dash cooldown reduction','冲刺冷却缩减','%']};
export function choiceDescription(choice,item,locale){
 const z=locale==='zh';
 if(choice.kind==='weapon'){const mode=weaponMode[item.mode]||['Weapon','武器'];const damage=Math.round(item.damage*(1+(choice.level-1)*.32));return mode[z?1:0]+'\n'+(z?'基础伤害 ':'Base damage ')+damage+'  ·  '+(z?'基础射程 ':'Base range ')+item.range;}
 const [en,zh,suffix]=passiveText[item.id];const step=item.step*(suffix==='%'?100:1);return (z?zh:en)+' +'+Number(step.toFixed(1))+suffix+(z?' / 级':' per level');
}
