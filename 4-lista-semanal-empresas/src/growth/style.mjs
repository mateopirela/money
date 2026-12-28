// Una maqueta de papel y un marcador amarillo: en la ciudad, en la lista y en los botones, amarillo quiere decir «esta empresa».
export const CSS = `
@font-face{font-family:"Schibsted Grotesk";src:url(/schibsted.woff2) format("woff2");font-weight:400 900;font-display:swap}
/* sistema:inicio (se edita en diseno/medidas.css y se copia con node diseno/aplicar.mjs) */
:root{
  --e2:.125rem;--e4:.25rem;--e8:.5rem;--e12:.75rem;--e16:1rem;--e24:1.5rem;--e32:2rem;--e48:3rem;--e64:4rem;--e96:6rem;--e128:8rem;
  --t1:.875rem;--t2:1rem;--t3:1.125rem;--t4:1.3125rem;--t5:1.75rem;--t6:clamp(2rem,2.8vw,2.5rem);--t7:clamp(2.75rem,4.45vw,4rem);--t8:clamp(4rem,7.25vw,6.5rem);
  --linea:1px;--trazo:2px;--foco:3px;
  --control:3.5rem;--control-s:2.75rem;--cabecera:4.5rem;
  --ancho:80rem;--lado:var(--e48);--seccion:var(--e128);--caja:calc(var(--ancho) + var(--lado)*2);--margen:max(var(--lado),calc((100vw - var(--ancho))/2));
}
@media (max-width:900px){:root{--cabecera:4rem;--lado:var(--e16);--seccion:var(--e64);--t4:1.25rem;--t5:1.5rem;--t6:2rem;--t7:2.5rem;--t8:clamp(2.75rem,13vw,4rem)}}
summary{position:relative;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}
summary::after{content:"";position:absolute;right:0;top:50%;width:var(--e24);height:var(--e24);margin-top:calc(var(--e12)*-1);background:linear-gradient(currentColor,currentColor) center/1rem var(--trazo) no-repeat,linear-gradient(currentColor,currentColor) center/var(--trazo) 1rem no-repeat}
details[open]>summary::after{background-size:1rem var(--trazo),0 0}
/* sistema:fin */
:root{--radio:4px;--radio-l:4px;--radio-b:var(--radio)}
:root{color-scheme:light;--ink:#171612;--soft:#5d594f;--model:#e6e2d9;--paper:#fff;--line:#d9d4c8;--mark:#ffd90f;--warn:#a3260a}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%;overflow-x:clip;scroll-padding-top:var(--e24)}
body{margin:0;background:var(--paper);color:var(--ink);font:400 var(--t3)/1.5 "Schibsted Grotesk","Helvetica Neue",Arial,sans-serif;overflow-x:clip}
h1,h2,h3{margin:0;line-height:1;text-wrap:balance;font-weight:700;letter-spacing:-.04em;overflow-wrap:break-word}
h1{font-size:var(--t7)}
h2{font-size:var(--t7)}
h3{font-size:var(--t4);line-height:1.15;letter-spacing:-.02em}
p{margin:0;max-width:62ch}
p+p,h2+p,h1+p{margin-top:var(--e16)}
h3+p{margin-top:var(--e12)}
a{color:inherit;text-underline-offset:4px;text-decoration-thickness:1.5px}
ul{margin:0;padding:0;list-style:none}
.small{font-size:var(--t1);color:var(--soft)}
.lede{font-size:var(--t4);line-height:1.42;max-width:44ch}
.band{padding:var(--seccion) var(--margen)}
:focus-visible{outline:var(--foco) solid var(--ink);outline-offset:3px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:var(--ink);color:#fff;padding:var(--e12) var(--e16);z-index:9}

.top{display:flex;gap:var(--e4) var(--e32);align-items:center;padding:0 var(--margen);min-height:var(--cabecera);border-bottom:var(--linea) solid var(--line)}
.top.over{position:absolute;inset:0 0 auto;z-index:5;border:0}
.top a{text-decoration:none;display:inline-flex;align-items:center;min-height:var(--control-s);font-weight:500}
.brand{font-weight:700!important;font-size:var(--t3);letter-spacing:-.025em;margin-right:auto;white-space:nowrap}
.brand svg{width:27px;height:27px;margin-right:var(--e12)}.brand .hi{fill:var(--mark)}
.btn,button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:var(--control);padding:var(--e12) var(--e24);border:0;border-radius:var(--radio);background:var(--ink);color:#fff;font:600 var(--t2)/1.2 "Schibsted Grotesk",Arial,sans-serif;letter-spacing:-.01em;text-decoration:none;text-align:center;cursor:pointer;transition:background-color .15s,color .15s}
button.quiet{background:none;color:var(--ink);box-shadow:inset 0 0 0 var(--trazo) var(--ink)}
.btn.small{min-height:var(--control-s);padding:var(--e8) var(--e16);font-size:var(--t2)}.top .btn{font-weight:600}
.btn:active,button:active{transform:translateY(1px)}
@media(hover:hover){.top a:not(.btn):hover{text-decoration:underline}.btn:hover,button:hover{background:var(--mark);color:var(--ink)}}

.viaje{position:relative;background:var(--model);overflow:clip}
.fijo{position:sticky;top:0;height:100vh;height:100svh;margin-bottom:-100vh;margin-bottom:-100svh;overflow:hidden;contain:strict}
.fijo img,.fijo canvas{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}
.fijo canvas{opacity:0;transition:opacity .25s}.vivo .fijo canvas{opacity:1}
.rotulos{position:absolute;inset:0;display:none}.vivo .rotulos{display:block}
.rotulos>*{position:absolute;left:0;top:0;visibility:hidden;opacity:0;will-change:transform}
.tag{background:var(--ink);color:#fff;border-radius:var(--radio);padding:var(--e8) var(--e12) var(--e12);font-size:var(--t1);line-height:1.3;white-space:nowrap}
.tag b{display:block;font-weight:700;font-size:var(--t3);letter-spacing:-.02em;color:var(--mark)}
.tag.out{background:#fff;color:var(--soft)}.tag.out b{color:var(--soft);text-decoration:line-through}
.slip{background:#fff;border-radius:var(--radio);padding:var(--e16) var(--e24) var(--e16);font-size:var(--t3);line-height:1.4;width:min(290px,70vw);box-shadow:0 18px 40px rgb(60 52 34/.22)}
.slip b{display:table;background:var(--mark);font-size:var(--t4);line-height:1.2;letter-spacing:-.025em;padding:var(--e2) var(--e8) var(--e4);margin:0 0 var(--e8) calc(var(--e8)*-1)}
.cap{position:relative;min-height:150vh;min-height:150svh;display:flex;align-items:flex-end;padding:0 var(--margen) var(--e32);pointer-events:none}
.cap .txt{pointer-events:auto;background:#fff;border-radius:var(--radio);padding:var(--e32) var(--e32) var(--e48);width:min(37vw,510px);margin-bottom:58vh;margin-bottom:calc(50svh - var(--e32));box-shadow:0 24px 60px rgb(60 52 34/.16)}
.cap h2{font-size:var(--t7)}.cap h2+p{font-size:var(--t4);line-height:1.42;margin-top:var(--e16)}
.cap.primero{min-height:100vh;min-height:100svh;align-items:stretch;padding-top:var(--e96)}
.primero .txt{background:none;box-shadow:none;padding:0;margin:0;width:100%;display:flex;flex-direction:column}
.primero h1{font-size:var(--t8);line-height:.92;letter-spacing:-.055em;max-width:9.6em}
.primero .lead{font-size:var(--t4);line-height:1.38;max-width:31ch;margin-top:var(--e24)}
.pick{margin-top:auto;background:#fff;border-radius:var(--radio);padding:var(--e24) var(--e24) var(--e24);width:fit-content;max-width:100%;box-shadow:0 24px 60px rgb(60 52 34/.16)}
.pick p{font-weight:600;font-size:var(--t3);letter-spacing:-.01em}
.chips{display:flex;flex-wrap:wrap;gap:var(--e8);margin-top:var(--e16)}
.chips a{display:inline-flex;align-items:center;min-height:var(--control);padding:var(--e8) var(--e16);background:var(--mark);border-radius:var(--radio);font-weight:600;text-decoration:none;font-size:var(--t3);letter-spacing:-.01em;transition:background-color .15s,color .15s}
@media(hover:hover){.chips a:hover{background:var(--ink);color:#fff}}

.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:var(--e16) var(--e64);margin-bottom:var(--e48)}.head p{font-size:var(--t3);color:var(--soft);max-width:38ch;margin:0}
.cols,.sheet summary{display:grid;grid-template-columns:1.25fr 1.35fr .8fr 88px 64px;gap:0 var(--e24);align-items:baseline}
.cols{font-size:var(--t1);color:var(--soft);padding:0 var(--e64) var(--e12) var(--e16)}.cols span:last-child,.sheet .n{text-align:right}
.sheet details{border-top:var(--linea) solid var(--ink)}.sheet details:last-of-type{border-bottom:var(--linea) solid var(--ink)}
.sheet summary{padding:var(--e24) var(--e64) var(--e24) var(--e16);font-size:var(--t3);min-height:64px;text-decoration:none;font-weight:400;transition:background-color .15s}
.sheet summary::after{right:var(--e16)}
.sheet summary b{font-size:var(--t5);letter-spacing:-.03em;line-height:1.1}
.sheet .n{font-weight:700;font-variant-numeric:tabular-nums;font-size:var(--t4)}.sheet .where,.sheet .date{color:var(--soft)}
.sheet [open] summary{background:var(--mark)}.sheet [open] :is(.where,.date){color:var(--ink)}
@media(hover:hover){.sheet details:not([open]) summary:hover{background:#fff6bd}}
.sheet dl{margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--e24) var(--e48);padding:var(--e24) var(--e16) var(--e32)}
dt{font-size:var(--t1);color:var(--soft)}dd{margin:var(--e4) 0 0;line-height:1.45}dd+dt{margin-top:var(--e16)}
.sheet>.small{margin-top:var(--e24);max-width:none}

.lists{background:var(--ink);color:#fff}.lists .head p{color:#bdb7a8}
.lists a{display:grid;grid-template-columns:1.6fr 1.2fr 240px;gap:var(--e4) var(--e32);align-items:baseline;text-decoration:none;padding:var(--e24) var(--e24) var(--e24);margin:0 calc(var(--e24)*-1);border-top:var(--linea) solid #48453c;transition:background-color .15s,color .15s}
.lists b{font-size:var(--t7);line-height:1;letter-spacing:-.045em}.lists i{font-style:normal;color:var(--mark);text-align:right}
@media(hover:hover){.lists a:hover{background:var(--mark);color:var(--ink)}.lists a:hover i{color:var(--ink)}}
.lists :focus-visible{outline-color:var(--mark)}

.terms{background:var(--model);display:grid;grid-template-columns:1.1fr 1fr;gap:var(--e64) var(--e96);align-items:end}
.cost h2,.price{font-size:var(--t8);line-height:.78;letter-spacing:-.07em;margin-left:-.04em}
.cost p,.price+p{font-size:var(--t4);line-height:1.4;margin-top:var(--e32);max-width:32ch}
.seats svg{display:block;width:100%;height:auto;margin-bottom:var(--e24)}.seats rect{fill:var(--mark)}.seats .hueco{fill:#8a6a00}
.nope{grid-column:1/-1;border-top:var(--linea) solid #bbb4a4;padding-top:var(--e32);display:grid;grid-template-columns:1.1fr 1fr;gap:var(--e16) var(--e96)}.nope h3{font-size:var(--t6);letter-spacing:-.035em;line-height:1.05}.nope p{margin:0;font-size:var(--t3)}
.try{background:var(--mark);display:grid;grid-template-columns:1fr 1fr;gap:var(--e48) var(--e96);align-items:end}.try h2{font-size:var(--t8);line-height:.88;letter-spacing:-.06em}.try h2+p{font-size:var(--t4);margin-top:var(--e32)}.try .small{color:#4a4212}
@media(hover:hover){.try button:hover{background:#fff}}

.hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:var(--e48) var(--e96);align-items:center;background:var(--model);padding-top:var(--e96)}
.hero h1+.lede{margin-top:var(--e24)}
.acts{display:flex;flex-wrap:wrap;gap:var(--e16) var(--e32);align-items:center;margin-top:var(--e32)}
.card,.join{background:#fff;border-radius:var(--radio);padding:var(--e32);box-shadow:0 24px 60px rgb(60 52 34/.16)}
.card h2,.join h2{font-size:var(--t5);line-height:1.06;letter-spacing:-.035em}.card h2{margin-top:var(--e16)}.card h2 a{text-decoration-thickness:2px}
.card .mark{display:table;background:var(--mark);padding:var(--e4) var(--e12) var(--e4);margin-left:calc(var(--e12)*-1);font-size:var(--t3);overflow-wrap:anywhere}
.card .small{margin-top:var(--e12)}
dl{margin:0}.card dl{display:grid;gap:var(--e16);margin:var(--e24) 0;padding-top:var(--e24);border-top:var(--linea) solid var(--line)}
.join .signup{margin-top:var(--e24)}
.note-bar{background:var(--ink);color:#fff;padding-top:var(--e16);padding-bottom:var(--e16)}

.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:var(--e32) var(--e96);align-items:start}
.row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:var(--e16) var(--e48);padding:var(--e32) 0 var(--e32);border-top:var(--linea) solid var(--ink)}
.row dl{display:grid;gap:var(--e16)}
.row h3{font-size:var(--t5);letter-spacing:-.03em;overflow-wrap:anywhere}
.row .job{margin-top:var(--e8);font-size:var(--t3)}.row .small{margin-top:var(--e8)}
.tools{display:flex;flex-wrap:wrap;gap:var(--e4) var(--e16)}
.score{font-weight:700;color:var(--ink);background:var(--mark);padding:var(--e2) var(--e8)}
.wash{background:var(--model)}
.bars{border-collapse:collapse;width:100%}
.bars caption{text-align:left;font-weight:700;font-size:var(--t3);padding-bottom:var(--e12)}
.bars th{font-weight:400;text-align:left;padding:var(--e8) var(--e16) var(--e8) 0;width:1%;white-space:nowrap}
.bars td{padding:var(--e8) 0}.bars td:last-child{width:3em;text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.bars svg{display:block;width:100%;height:28px;color:#fff}.bars tr.now svg,.charts>.bars svg{color:var(--mark)}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--e48) var(--e96);margin-top:var(--e48);align-items:start}
.min{padding-top:var(--e12)}

.offer .price{font-size:var(--t8)}
.offer .split{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr)}
.ledger{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--e32) var(--e48)}
.ledger li{padding:var(--e16) 0;border-top:var(--linea) solid var(--line)}.ledger h3{padding-bottom:var(--e16)}
form{margin:0}
.buy{margin-top:var(--e32);max-width:460px}.buy .small{margin-top:var(--e16)}
.check{display:flex;gap:var(--e12);align-items:flex-start;margin-bottom:var(--e24);font-size:var(--t2);font-weight:400;line-height:1.45}
.check input{flex:none;width:24px;height:24px;margin:0;accent-color:var(--ink)}
.status{font-weight:700;margin-bottom:var(--e16)}
.status[role=alert]{color:var(--warn);margin-top:var(--e24)}
.signup{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--e16) var(--e12);align-items:end}
.pickform{grid-template-columns:repeat(2,minmax(0,1fr))}.pickform button{grid-column:1/-1}
label{font-weight:600;font-size:var(--t2)}
.field label{display:block;margin-bottom:var(--e8)}
input[type=email],input[type=text],select{width:100%;min-height:var(--control);padding:var(--e12) var(--e16);border:var(--trazo) solid var(--ink);border-radius:var(--radio);background:#fff;color:var(--ink);font:400 var(--t2)/1.2 "Schibsted Grotesk",Arial,sans-serif}
.signup .small{grid-column:1/-1}
.stackform{display:grid;gap:var(--e24);max-width:480px;margin-top:var(--e32)}.stackform button{justify-self:start}
.faq{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--e48) var(--e96);margin-top:var(--e48)}

.prose{max-width:760px}.prose h1,.single h1{font-size:var(--t7)}.prose h1+p,.single h1+p{margin-top:var(--e24);font-size:var(--t3)}
.prose h2{font-size:var(--t5);letter-spacing:-.025em;line-height:1.15;margin:var(--e48) 0 var(--e12)}.prose h2+p{margin-top:0}
.prose ul{list-style:disc;padding-left:var(--e24);margin-top:var(--e12)}.prose li+li{margin-top:var(--e8)}
.single{max-width:760px;min-height:46vh}
.bar{display:flex;flex-wrap:wrap;gap:var(--e16) var(--e32);align-items:center;margin-top:var(--e32)}
.weeks{display:flex;flex-wrap:wrap;gap:var(--e4) var(--e24);margin-top:var(--e16)}.weeks a,.weeks strong{display:inline-flex;align-items:center;min-height:var(--control-s)}
.block details summary{width:fit-content;font-weight:600;min-height:var(--control-s);display:flex;align-items:center;padding-right:var(--e32)}
.block h2{font-size:var(--t5);letter-spacing:-.03em}
.block{border-top:var(--linea) solid var(--ink);padding:var(--e32) 0}.single>p+.block{margin-top:var(--e48)}

.foot{padding-top:var(--e48);padding-bottom:var(--e48);font-size:var(--t2);border-top:var(--linea) solid var(--line)}
.foot nav{display:flex;flex-wrap:wrap;gap:0 var(--e32);margin-bottom:var(--e12)}.foot nav a{display:inline-flex;align-items:center;min-height:var(--control-s)}
.foot p{color:var(--soft)}

@media(max-width:900px){
.top{gap:var(--e4) var(--e16)}.top .opt{display:none}.brand{}.brand svg{width:23px;height:23px}
.cap{padding:0 var(--e16);min-height:140svh}.cap .txt{width:100%;padding:var(--e24) var(--e24) var(--e24);margin-bottom:calc(20svh + var(--e24))}
.cap h2{font-size:var(--t6)}.cap h2+p{font-size:var(--t3);margin-top:var(--e12)}
.cap.primero{padding:var(--e64) var(--lado) var(--e16)}.primero .txt{padding:0;margin:0}
.primero h1{;line-height:.94}.primero .lead{font-size:var(--t3);margin-top:var(--e16)}
.pick{margin:auto 0 0;padding:var(--e16)}.chips{gap:var(--e8);margin-top:var(--e12)}.chips a{padding:var(--e8) var(--e12);font-size:var(--t2)}
.tag{;padding:var(--e8) var(--e12)}.tag b{font-size:var(--t1)}.slip{font-size:var(--t1);padding:var(--e12) var(--e16) var(--e16);width:264px}.slip b{font-size:var(--t3)}
.terms,.try,.nope,.hero,.split,.offer .split,.charts,.faq,.ledger,.row{grid-template-columns:minmax(0,1fr)}
.head{margin-bottom:var(--e32)}.head p{}
.cols{display:none}
.sheet summary{grid-template-columns:minmax(0,1fr) auto;gap:var(--e4) var(--e16);padding:var(--e16) var(--e48) var(--e16) var(--e12);margin:0 calc(var(--e12)*-1);font-size:var(--t2)}.sheet summary::after{right:var(--e12)}.sheet summary b{font-size:var(--t4)}.sheet .n{grid-area:1/2}.sheet .job{grid-column:1/-1}.sheet .date{text-align:right}
.sheet dl{grid-template-columns:minmax(0,1fr);gap:var(--e16);padding:var(--e24) 0 var(--e32)}
.lists a{grid-template-columns:minmax(0,1fr);padding:var(--e16) var(--e24) var(--e24)}.lists i{text-align:left}.lists b{;margin-bottom:var(--e4)}
.terms,.try{gap:var(--e48)}.cost h2{font-size:var(--t8)}
.hero{padding-top:var(--e48);gap:var(--e48)}.lede{font-size:var(--t3)}.card,.join{padding:var(--e24) var(--e24)}
.row{gap:var(--e24)}.offer .price{}
}
@media(max-width:900px) and (max-height:720px){.primero h1{font-size:var(--t7)}.primero .lead{font-size:var(--t3);margin-top:var(--e8)}.pick{padding:var(--e12)}.chips{gap:var(--e4)}.chips a{min-height:var(--control-s)}}
@media(min-width:901px) and (max-height:800px){.primero h1{font-size:var(--t7)}.primero .lead{font-size:var(--t3);margin-top:var(--e12)}}
@media(max-width:560px){
.signup{grid-template-columns:minmax(0,1fr)}.signup button,.buy button,.buy .btn,.hero .acts .btn{width:100%}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{.top,.foot,form,.bar{display:none}}
`.trim();
