const dialog = document.querySelector('dialog');
const player = dialog.querySelector('video');
const sound = document.querySelector('#sound');
const opener = document.querySelector('.watch');
opener.onclick = () => {
  dialog.showModal();
  player.muted = true;
  player.currentTime = 0;
  player.play().catch(() => {}); // Native controls remain available.
};
sound.onclick = () => { player.muted = !player.muted; if (!player.muted && !player.volume) player.volume = .65; };
player.onvolumechange = () => { sound.textContent = player.muted || !player.volume ? 'Sound on' : 'Mute'; };
document.querySelector('#close').onclick = () => dialog.close();
dialog.onclose = () => { player.pause(); player.muted = true; opener.focus(); };
dialog.onclick = e => {
  const r = dialog.getBoundingClientRect();
  if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close();
};
// State images stay local. The two-device timing is illustrative.
// Screens 04 and 01 → 05 → 06. Frame counts follow the 60 fps Rive source.
const demo=document.querySelector('.showcase');
const devices=[...demo.querySelectorAll('.device')];
const got=document.getElementById('got'),hint=document.getElementById('hint');
const motion=matchMedia('(prefers-reduced-motion: reduce)');
const frame=1000/60;
const sources=['/assets/add.webp','/assets/list.webp','/assets/added.webp','/assets/checked.webp'];
const pictures=sources.map(src=>{const img=new Image();img.src=src;return img;});
const stages=[[0,1],[2,2],[3,3]];
const descriptions=['Add item sheet with three lemons ready to add.','Four produce items before adding lemons.','Five produce items including lemons.','Bananas and avocados checked off. Three lemons remain on the list with apples and tomatoes.'];
const actions=['Add 3 lemons','Check off two items','Start again'];
const notes=['Try adding lemons from home.','Both phones show 3 lemons.','Three items left on both phones.'];
let step=0,busy=false;
const wait=ms=>new Promise(done=>setTimeout(done,ms));
function paint(device,which){
  device.querySelector('.capture').src=pictures[which].src;
  device.classList.toggle('added',which===2);
}
function animate(node,keys,duration,opts={}){
  if(!motion.matches && node.animate)node.animate(keys,{duration,easing:'ease-out',...opts});
}
async function tap(device,top,left,check=false){
  const pulse=device.querySelector('.touch');
  pulse.style.top=top; pulse.style.left=left;
  animate(pulse,[{transform:'translate(-50%,-50%) scale(.32)',opacity:1},{transform:'translate(-50%,-50%) scale(1.2)',opacity:0}],420);
  if(check){
    const tick=device.querySelector('.tick');
    tick.style.top=top;tick.style.left=left;
    animate(tick,[{opacity:1,transform:'translate(-50%,-50%) scale(.45)'},{opacity:1,transform:'translate(-50%,-50%) scale(1.2)'},{opacity:1,transform:'translate(-50%,-50%) scale(1)'}],14*frame,{fill:'forwards'});
    animate(tick.querySelector('path'),[{strokeDashoffset:1},{strokeDashoffset:0}],14*frame,{delay:8*frame,fill:'both'});
  }
  await wait(check?30*frame:240);
  device.querySelectorAll('.tick,.tick path').forEach(x=>x.getAnimations().forEach(a=>a.cancel()));
}
async function update(device,which){
  paint(device,which);
  animate(device.querySelector('.capture'),[{opacity:.45},{opacity:1}],190);
  if(which===2)animate(device.querySelector('.crop'),[{transform:'translateX(100%)'},{transform:'translateX(0)'}],22*frame);
  animate(device.querySelector('.glass'),[{boxShadow:'0 0 0 0 #f88747'},{boxShadow:'0 0 0 5px #f88747'},{boxShadow:'0 0 0 0 transparent'}],620);
}
async function advance(){
  if(busy)return;
  busy=true;got.setAttribute('aria-disabled','true');
  const [home,shop]=devices;
  if(!motion.matches && step===0){
    hint.textContent='Adding 3 lemons at home…';
    await tap(home,'89.8%','50%');
    update(home,2);await wait(540);update(shop,2);await wait(370);
  }else if(!motion.matches && step===1){
    hint.textContent='Bananas in the cart…';
    await tap(shop,'51%','10.6%',true);
    hint.textContent='And the avocados…';
    await tap(shop,'70.9%','10.6%',true);
    update(shop,3);await wait(480);update(home,3);await wait(250);
  }
  step=(step+1)%3;
  devices.forEach((d,i)=>paint(d,stages[step][i]));
  hint.textContent=notes[step];got.textContent=actions[step];
  busy=false;got.removeAttribute('aria-disabled');
}
got.onclick=advance;
devices.forEach(d=>d.onclick=advance);
const inspect=document.querySelector('#inspect'),swap=document.querySelector('#switchView');
let side=0;
function displayStill(){
  const which=stages[step][side];
  document.querySelector('#still').src=pictures[which].src;
  document.querySelector('#still').alt=descriptions[which];
  document.querySelector('#detail').hidden=which!==2;
  document.querySelector('#inspectTitle').textContent=side?'In the aisle':'At home';
  swap.textContent=side?'See home':'See aisle';
}
document.querySelector('#zoom').onclick=()=>{
  if(busy)return;
  side=0;displayStill();inspect.showModal();
};
swap.onclick=()=>{side=1-side;displayStill()};
document.querySelector('#dismiss').onclick=()=>inspect.close();
function receipt(){
  const two = document.querySelector('input[value="two"]').checked;
  const fill = (id,s) => document.getElementById(id).textContent = s;
  fill('mstore',two?'B':'A');fill('estore',two?'B':'A');
  fill('milk',two?'$4.50':'$5.50');fill('eggs',two?'$3.75':'$4.75');
  fill('total',two?'$10.50':'$12.50');
  fill('decision',two?'Milk and eggs from Store B cost $2 less.':'Everything from Store A.');
}
document.querySelector('fieldset').onchange = receipt;
receipt();
