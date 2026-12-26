const $=i=>document.getElementById(i),cv=$('c'),g=cv.getContext('2d'),TAU=Math.PI*2;
// Um texto do projeto pode ser uma frase só ou uma por idioma: {"pt-BR": "...", "en": "..."}.
let L=D.idioma,X=D.textos[L];const tr=v=>typeof v==='string'?v:v[L]||v['pt-BR']||v.en;
const TEMA=D.passos.length>0,rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const COR=Object.fromEntries(Object.entries(D.grupos).map(([k,v])=>[k,rgb(v.cor)]));
const num=n=>n.toLocaleString(L),frase=(t,v)=>t.replace(/\{(\w+)\}/g,(_,k)=>v[k]);
// No desenho cabe só o fim do caminho; o painel mostra o nome inteiro.
const curto=m=>{const n=tr(D.mods[m].n);return n.length>22&&n.includes('/')?'…/'+n.split('/').pop():n;};
const cor=(k,a)=>`rgba(${COR[k]},${a})`,N=D.files.length,M=D.mods.length;
const membros=D.mods.map((_,m)=>D.files.flatMap((f,i)=>f[1]===m?[i]:[]));
const maxL=Math.max(...D.files.map(f=>f[2]));
const calmo=matchMedia('(prefers-reduced-motion: reduce)').matches;
let W=0,H=0,cx=0,cy=0,R=0,zoom=1,girX=0,girY=0,alvoX=0,morf=0,alvoMorf=0,sel=-1,passo=0,prog=0,tocando=!calmo,salto=Math.max(1,Math.ceil(D.links.length/4000)),sobre=-1,arrasto=null,ocioso=0;
const peso=membros.map(m=>Math.sqrt(m.length)+2),larg=peso.slice(),ini=[],fim=[],P=Array.from({length:N},()=>({}));
const seta=new Set();

// Áreas de texto da página: nome de módulo que cairia em cima delas não é desenhado (o painel lista todos).
let ocupado=[];
function tamanho(){const d=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=W*d;cv.height=H*d;g.setTransform(d,0,0,d,0,0);
 const cel=W<=820,alto=$('resumo').getBoundingClientRect().bottom+22,baixo=document.querySelector('aside').getBoundingClientRect().top-6;cx=cel?W/2:(W-330)/2;cy=cel?(alto+baixo)/2:H/2+4;R=cel?Math.max(60,Math.min(W*.33,(baixo-alto)/2.95)):Math.min((W-330)*.29,H*.31);
 ocupado=[...document.querySelectorAll('header>*,#legenda>*,footer>a')].map(e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect();}).filter(r=>r.width).map(r=>[r.left,r.top,r.width,r.height]);}
addEventListener('resize',tamanho);tamanho();

// Circulo (como um relogio) e esfera (cada modulo e um gomo): a mesma lista de arquivos em duas posicoes.
function posicoes(){
 const soma=peso.reduce((a,b)=>a+b,0),extra=sel<0?0:soma*Math.min(.45,membros[sel].length*.04);let t=0;
 for(let m=0;m<M;m++){larg[m]+=((peso[m]+(m===sel?extra:0))-larg[m])*.12;t+=larg[m];}
 let a=-Math.PI/2;const vao=.022;
 for(let m=0;m<M;m++){const l=larg[m]/t*TAU;ini[m]=a+vao;fim[m]=a+l-vao;a+=l;
  const q=membros[m],n=q.length;
  q.forEach((i,k)=>{const u=(k+.5)/n,an=ini[m]+(fim[m]-ini[m])*u,lat=Math.asin(1.8*u-.9),lon=(ini[m]+fim[m])/2+((k%3)-1)*(fim[m]-ini[m])*.25;
   const x=Math.cos(an)*(1-morf)+Math.cos(lat)*Math.cos(lon)*morf,y=Math.sin(an)*(1-morf)+Math.sin(lat)*morf,z=Math.cos(lat)*Math.sin(lon)*morf;
   P[i].v=[x,y,z];});}
}
function proj(v,r=1){let[x,y,z]=v;x*=r;y*=r;z*=r;
 const c=Math.cos(girY),s=Math.sin(girY);[x,z]=[x*c+z*s,z*c-x*s];
 const d=Math.cos(girX),e=Math.sin(girX);[y,z]=[y*d-z*e,y*e+z*d];
 const f=3.4/(3.4-z);return[cx+x*R*zoom*f,cy+y*R*zoom*f,z];}
const meio=(a,b,k)=>a.map((q,i)=>(q+b[i])/2*k);
const ponto=(a,c,b,t)=>a.map((q,i)=>(1-t)*(1-t)*q+2*t*(1-t)*c[i]+t*t*b[i]);
function curva(a,b,k){const c=proj(meio(P[a].v,P[b].v,k)),p=proj(P[a].v),q=proj(P[b].v);g.beginPath();g.moveTo(p[0],p[1]);g.quadraticCurveTo(c[0],c[1],q[0],q[1]);g.stroke();}
const noModo=()=>sel<0;

function desenhar(){
 g.clearRect(0,0,W,H);posicoes();
 const emCaminho=noModo(),at=D.passos[passo],foco=sobre>=0?sobre:-1;seta.clear();
 g.lineWidth=.7;
 for(let n=0;n<D.links.length;n+=foco<0&&sel<0?salto:1){const[a,b]=D.links[n],ma=D.files[a][1],mb=D.files[b][1];let o;
  if(foco>=0)o=a===foco||b===foco?.95:.03;else if(sel>=0)o=ma===sel||mb===sel?.42:.025;else o=.1;
  if(o>.3){seta.add(a);seta.add(b);}
  g.strokeStyle=cor(D.mods[mb].g,o);curva(a,b,.18+.5*morf);}
 for(let i=0;i<N;i++){const[f,m,l]=D.files[i],k=D.mods[m].g,alto=.05+.24*Math.sqrt(l/maxL),v=P[i].v,p=proj(v,1.03),q=proj(v,1.03+alto),fundo=morf*(p[2]<0?.55:0);
  let o=foco>=0?(i===foco||seta.has(i)?1:.2):sel>=0?(m===sel?1:seta.has(i)?.75:.16):.62;
  g.strokeStyle=cor(k,o*(1-fundo));g.lineWidth=i===foco||m===sel?2.4:1.5;g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(q[0],q[1]);g.stroke();P[i].t=q;}
 g.font='12.5px system-ui,"Segoe UI",sans-serif';g.textBaseline='middle';
 const usados=[...ocupado];
 for(let m=0;m<M;m++){const k=D.mods[m].g,vivo=sel===m||(emCaminho&&TEMA&&D.files[at.i][1]===m),n=14;
  if(morf<.98){g.beginPath();for(let s=0;s<=n;s++){const a=ini[m]+(fim[m]-ini[m])*s/n,p=proj([Math.cos(a),Math.sin(a),0],1.37);s?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]);}
   g.strokeStyle=cor(k,(vivo?1:.42)*(1-morf));g.lineWidth=vivo?4:1.6;g.stroke();}
  const a=(ini[m]+fim[m])/2,p=proj([Math.cos(a),Math.sin(a)*(1-morf),Math.sin(a)*morf],1.45);
  if(morf>.5&&p[2]<-.15&&!vivo)continue;
  const cel=W<=820;if(cel&&!vivo)continue;
  const esq=p[0]<cx-4,x=p[0],w=g.measureText(curto(m)).width,cxa=[esq?x-w:x,p[1]-8,w,16];
  if(!vivo&&usados.some(u=>cxa[0]<u[0]+u[2]+6&&u[0]<cxa[0]+cxa[2]+6&&cxa[1]<u[1]+u[3]&&u[1]<cxa[1]+16))continue;usados.push(cxa);
  g.textAlign=esq?'right':'left';g.fillStyle=vivo?'#fff':'rgba(190,208,210,.8)';
  if(cel){const mw=Math.min(Math.max(x,w/2+8),W-w/2-8);g.textAlign='center';g.fillText(curto(m),mw,p[1]);}else g.fillText(curto(m),x,p[1]);}
 if(emCaminho&&TEMA&&foco<0)caminho();
 if(foco>=0){const t=P[foco].t,n=D.files[foco][0].split('/').pop(),w=g.measureText(n).width+16,x=Math.min(Math.max(t[0]+10,6),W-w-6);
  g.fillStyle='#07131af5';g.strokeStyle='#3d5c63';g.lineWidth=1;g.beginPath();g.roundRect(x,t[1]-14,w,28,6);g.fill();g.stroke();g.fillStyle='#fff';g.textAlign='left';g.fillText(n,x+8,t[1]);}
}
// Arquivos vizinhos no circulo: a bolinha do passo entra um pouco para dentro, para os numeros nao se cobrirem.
const FUNDO=D.passos.map((p,k)=>.85**D.passos.slice(0,k).filter(o=>D.files[o.i][1]===D.files[p.i][1]&&Math.abs(o.i-p.i)<7).length),base=s=>P[s.i].v.map(q=>q*FUNDO[D.passos.indexOf(s)]);
function caminho(){
 const C=s=>rgb(D.quem[s.q].cor);
 const trecho=(a,b,ate)=>{const u=base(a),v=base(b),c=meio(u,v,.35+1.15*morf);g.beginPath();for(let s=0;s<=26;s++){const p=proj(ponto(u,c,v,ate*s/26));s?g.lineTo(p[0],p[1]):g.moveTo(p[0],p[1]);}return proj(ponto(u,c,v,ate));};
 for(let s=1;s<=passo;s++){const a=D.passos[s-1],b=D.passos[s],ult=s===passo,k=C(b);const p=trecho(a,b,ult?Math.min(prog*1.6,1):1);
  g.strokeStyle=`rgba(${k},.2)`;g.lineWidth=ult?9:5;g.stroke();g.strokeStyle=`rgba(${k},${ult?1:.7})`;g.lineWidth=ult?2.8:1.8;g.stroke();
  if(ult&&prog<.63){g.fillStyle='#fff';g.beginPath();g.arc(p[0],p[1],5,0,TAU);g.fill();}}
 for(let s=0;s<=passo;s++){const a=D.passos[s],chegou=s<passo||s===0||prog>=.62,p=proj(base(a)),k=C(a);if(!chegou)continue;
  g.fillStyle='#03080d';g.strokeStyle=`rgb(${k})`;g.lineWidth=2;g.beginPath();g.arc(p[0],p[1],s===passo?11:9,0,TAU);g.fill();g.stroke();
  g.fillStyle='#fff';g.textAlign='center';g.font='600 11px system-ui,"Segoe UI",sans-serif';g.fillText(s+1,p[0],p[1]+.5);}
}

const el=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e;};
const nomes=(m,ida)=>{const q={};for(const[a,b]of D.links){const x=D.files[ida?a:b][1],y=D.files[ida?b:a][1];if(x===m&&y!==m)q[y]=(q[y]||0)+1;}
 return Object.entries(q).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>`${tr(D.mods[k].n)} (${v})`).join(', ')||X.nenhum;};
const quem=(texto,cor)=>{const e=el('div',texto,'quem');e.style.color=cor;return e;};
const resumo=()=>frase(X.resumo,{arquivos:num(N),ligacoes:num(D.links.length)});
function ficha(){const f=$('ficha');
 if(sel>=0){const q=membros[sel],g=D.grupos[D.mods[sel].g],linhas=q.reduce((a,i)=>a+D.files[i][2],0);
  f.replaceChildren(quem(tr(g.nome),g.cor),el('h2',tr(D.mods[sel].n)),el('p',frase(X.tamanho,{arquivos:num(q.length),linhas:num(linhas)})),el('p',frase(X.usa,{lista:nomes(sel,true)})),el('p',frase(X.usado,{lista:nomes(sel,false)})));}
 else if(TEMA){const s=D.passos[passo],r=D.quem[s.q];f.replaceChildren(quem(tr(r.nome),r.cor),el('h2',`${passo+1}. ${tr(s.t)}`),el('p',tr(s.d)),el('code',D.files[s.i][0]));}
 else f.replaceChildren(el('h2',X.voltar),el('p',resumo()+'.'),el('p',X.legenda));
 const atual=TEMA?(sel<0?passo:-1):sel;
 [...$('passos').querySelectorAll('button')].forEach((b,i)=>i===atual?(b.setAttribute('aria-current','step'),b.scrollIntoView({block:'nearest'})):b.removeAttribute('aria-current'));
 $('modulo').value=sel;$('tocar').textContent=TEMA?(tocando&&sel<0?X.pausar:X.tocar):(tocando?X.pausarVolta:X.tocarVolta);}
const ir=(n,para)=>{sel=-1;passo=(n+D.passos.length)%D.passos.length;prog=calmo?1:0;if(para)tocando=false;ficha();};
const modulo=m=>{sel=m;tocando=m<0&&tocando&&TEMA;ficha();};
const andar=d=>TEMA?ir(passo+d,true):modulo(sel<0?(d>0?0:M-1):(sel+d+M)%M);
$('tocar').onclick=()=>{if(TEMA&&sel>=0){sel=-1;tocando=true;}else tocando=!tocando;if(TEMA&&tocando&&passo===D.passos.length-1&&prog>=1)ir(0);prog=TEMA?prog:1;ficha();};
$('antes').onclick=()=>andar(-1);$('depois').onclick=()=>andar(1);
$('esfera').onclick=e=>{alvoMorf=alvoMorf?0:1;alvoX=alvoMorf?-.35:0;e.currentTarget.setAttribute('aria-pressed',!!alvoMorf);if(calmo)morf=alvoMorf;};
$('modulo').onchange=e=>modulo(+e.target.value);
// Tudo o que é texto fixo da página; roda de novo quando a pessoa troca o idioma.
function rotulos(){const s=$('modulo'),opcao=(texto,valor)=>{const o=el('option',texto);o.value=valor;s.append(o);};
 document.documentElement.lang=L;document.title=tr(D.titulo);$('titulo').textContent=tr(D.titulo);$('resumo').textContent=resumo();
 s.replaceChildren();opcao(TEMA?X.escolher:X.voltar,-1);D.mods.forEach((m,i)=>opcao(tr(m.n),i));
 $('passos').replaceChildren(...(TEMA?D.passos:D.mods).map((p,i)=>{const li=el('li'),b=el('button',TEMA?`${i+1}. ${tr(p.t)}`:tr(p.n));b.style.setProperty('--tom',TEMA?D.quem[p.q].cor:D.grupos[p.g].cor);b.onclick=()=>TEMA?ir(i,true):modulo(i);li.append(b);return li;}));
 $('legenda').replaceChildren(...[...new Set(D.mods.map(m=>m.g))].map(k=>{const s=el('span'),c=el('i','','cor');c.style.background=D.grupos[k].cor;s.append(c,tr(D.grupos[k].nome));return s;}),el('div',X.legenda,'nota'));
 if(D.semLigacoes.length)$('legenda').append(el('div',frase(X.semLigacoes,{lista:D.semLigacoes.join(', ')}),'nota'));
 $('esfera').textContent=X.esfera;$('assinatura').lastChild.textContent=X.assinatura;$('assinatura').hidden=!D.assinatura;$('idioma').textContent=X.sigla;$('idioma').lang=L==='en'?'pt-BR':'en';
 for(const[id,texto]of[['c',X.descricao],['antes',X.antes],['depois',X.depois],['modulo',X.escolher],['idioma',X.trocar]])$(id).setAttribute('aria-label',texto);
 ficha();tamanho();}
$('assinatura').firstChild.src=document.querySelector('link[rel=icon]').href;
$('idioma').onclick=()=>{L=L==='en'?'pt-BR':'en';X=D.textos[L];rotulos();};

const perto=(x,y)=>{let b=-1,d=14;for(let i=0;i<N;i++){const t=P[i].t;if(!t||(morf>.5&&t[2]<0))continue;const v=proj(P[i].v,1.03),dx=t[0]-v[0],dy=t[1]-v[1],u=Math.max(0,Math.min(1,((x-v[0])*dx+(y-v[1])*dy)/(dx*dx+dy*dy||1))),e=Math.hypot(x-v[0]-u*dx,y-v[1]-u*dy);if(e<d){d=e;b=i;}}return b;};
const setor=(x,y)=>{const r=Math.hypot(x-cx,y-cy)/(R*zoom);if(morf>.5||r<.98||r>1.9)return-1;let a=Math.atan2(y-cy,x-cx);if(a<-Math.PI/2)a+=TAU;for(let m=0;m<M;m++)if(a>=ini[m]-.03&&a<=fim[m]+.03)return m;return-1;};
cv.onpointerdown=e=>{arrasto={x:e.clientX,y:e.clientY,gx:girX,gy:girY,andou:false};cv.setPointerCapture(e.pointerId);};
cv.onpointermove=e=>{if(arrasto){const dx=e.clientX-arrasto.x,dy=e.clientY-arrasto.y;if(Math.hypot(dx,dy)>5)arrasto.andou=true;if(arrasto.andou){girY=arrasto.gy+dx*.006;alvoX=girX=Math.max(-1.3,Math.min(1.3,arrasto.gx+dy*.006));ocioso=performance.now()+2500;sobre=-1;}}else sobre=e.pointerType==='mouse'?perto(e.clientX,e.clientY):-1;};
cv.onpointerup=e=>{if(arrasto&&!arrasto.andou){const i=perto(e.clientX,e.clientY),m=i>=0?D.files[i][1]:setor(e.clientX,e.clientY);modulo(m===sel?-1:m);}arrasto=null;};
cv.onpointerleave=()=>sobre=-1;
cv.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.6,Math.min(2.6,zoom*Math.exp(-e.deltaY*.001)));},{passive:false});
document.onkeydown=e=>{if(e.key==='Escape')modulo(-1);};

let ant=performance.now();
function quadro(t){const dt=Math.min((t-ant)/1000,.05);ant=t;morf+=(alvoMorf-morf)*Math.min(1,dt*4);
 if(!arrasto&&t>ocioso&&!calmo){if(alvoMorf)girY+=dt*.16;else{girY=Math.atan2(Math.sin(girY),Math.cos(girY));girY+=(Math.sin(t*.00035)*.32-girY)*dt*2;alvoX=Math.sin(t*.00027)*.16;}}
 girX+=(alvoX-girX)*Math.min(1,dt*2);
 if(!TEMA){if(tocando&&(prog+=dt/4.5)>=1){prog=0;sel=(sel+1)%M;ficha();}}
 else if(sel<0){if(prog<1)prog=Math.min(1,prog+dt/3.4);else if(tocando)ir(passo+1);}
 desenhar();requestAnimationFrame(quadro);}
rotulos();requestAnimationFrame(quadro);
