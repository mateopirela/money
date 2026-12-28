// Una maqueta de papel y un marcador amarillo: en la ciudad, en la lista y en los botones, amarillo quiere decir «esta empresa».
export const CSS = `
@font-face{font-family:"Schibsted Grotesk";src:url(/schibsted.woff2) format("woff2");font-weight:400 900;font-display:swap}
:root{color-scheme:light;--ink:#171612;--soft:#5d594f;--model:#e6e2d9;--paper:#fff;--line:#d9d4c8;--mark:#ffd90f;--warn:#a3260a;--side:max(32px,calc((100vw - 1360px)/2))}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%;overflow-x:clip;scroll-padding-top:24px}
body{margin:0;background:var(--paper);color:var(--ink);font:400 17px/1.5 "Schibsted Grotesk","Helvetica Neue",Arial,sans-serif;overflow-x:clip}
h1,h2,h3{margin:0;line-height:1;text-wrap:balance;font-weight:700;letter-spacing:-.04em;overflow-wrap:break-word}
h1{font-size:clamp(40px,5.6vw,80px)}
h2{font-size:clamp(36px,4.8vw,68px)}
h3{font-size:24px;line-height:1.15;letter-spacing:-.02em}
p{margin:0;max-width:62ch}
p+p,h2+p,h1+p{margin-top:16px}
h3+p{margin-top:10px}
a{color:inherit;text-underline-offset:4px;text-decoration-thickness:1.5px}
ul{margin:0;padding:0;list-style:none}
.small{font-size:15px;color:var(--soft)}
.lede{font-size:21px;line-height:1.42;max-width:44ch}
.band{padding:104px var(--side)}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:var(--ink);color:#fff;padding:12px 16px;z-index:9}

.top{display:flex;gap:4px 30px;align-items:center;padding:0 var(--side);min-height:76px;border-bottom:1px solid var(--line)}
.top.over{position:absolute;inset:0 0 auto;z-index:5;border:0;padding:0 32px}
.top a{text-decoration:none;display:inline-flex;align-items:center;min-height:44px;font-weight:500}
.brand{font-weight:700!important;font-size:19px;letter-spacing:-.025em;margin-right:auto;white-space:nowrap}
.brand svg{width:27px;height:27px;margin-right:10px}.brand .hi{fill:var(--mark)}
.btn,button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:56px;padding:12px 26px;border:0;border-radius:4px;background:var(--ink);color:#fff;font:600 18px/1.2 "Schibsted Grotesk",Arial,sans-serif;letter-spacing:-.01em;text-decoration:none;text-align:center;cursor:pointer;transition:background-color .15s,color .15s}
button.quiet{background:none;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--ink)}
.btn:active,button:active{transform:translateY(1px)}
@media(hover:hover){.top a:hover{text-decoration:underline}.btn:hover,button:hover{background:var(--mark);color:var(--ink)}}

.viaje{position:relative;background:var(--model);overflow:clip}
.fijo{position:sticky;top:0;height:100vh;height:100svh;margin-bottom:-100vh;margin-bottom:-100svh;overflow:hidden;contain:strict}
.fijo img,.fijo canvas{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover}
.fijo canvas{opacity:0;transition:opacity .6s}.vivo .fijo canvas{opacity:1}
.rotulos{position:absolute;inset:0;display:none}.vivo .rotulos{display:block}
.rotulos>*{position:absolute;left:0;top:0;visibility:hidden;opacity:0;will-change:transform}
.tag{background:var(--ink);color:#fff;border-radius:4px;padding:9px 13px 10px;font-size:15px;line-height:1.3;white-space:nowrap}
.tag b{display:block;font-weight:700;font-size:18px;letter-spacing:-.02em;color:var(--mark)}
.tag.out{background:#fff;color:var(--soft)}.tag.out b{color:var(--soft);text-decoration:line-through}
.slip{background:#fff;border-radius:4px;padding:16px 20px 18px;font-size:17px;line-height:1.4;width:min(290px,70vw);box-shadow:0 18px 40px rgb(60 52 34/.22)}
.slip b{display:table;background:var(--mark);font-size:21px;line-height:1.2;letter-spacing:-.025em;padding:2px 7px 3px;margin:0 0 9px -7px}
.cap{position:relative;min-height:150vh;min-height:150svh;display:flex;align-items:flex-end;padding:0 32px 32px;pointer-events:none}
.cap .txt{pointer-events:auto;background:#fff;border-radius:6px;padding:36px 38px 40px;width:min(37vw,510px);margin-bottom:58vh;margin-bottom:calc(50svh - 32px);box-shadow:0 24px 60px rgb(60 52 34/.16)}
.cap h2{font-size:clamp(36px,4.2vw,62px)}.cap h2+p{font-size:20px;line-height:1.42;margin-top:18px}
.cap.primero{min-height:100vh;min-height:100svh;align-items:stretch;padding-top:108px}
.primero .txt{background:none;box-shadow:none;padding:0;margin:0;width:100%;display:flex;flex-direction:column}
.primero h1{font-size:clamp(56px,7.5vw,118px);line-height:.92;letter-spacing:-.055em;max-width:9.6em}
.primero .lead{font-size:22px;line-height:1.38;max-width:31ch;margin-top:24px}
.pick{margin-top:auto;background:#fff;border-radius:6px;padding:20px 22px 22px;width:fit-content;max-width:100%;box-shadow:0 24px 60px rgb(60 52 34/.16)}
.pick p{font-weight:600;font-size:18px;letter-spacing:-.01em}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.chips a{display:inline-flex;align-items:center;min-height:52px;padding:8px 18px;background:var(--mark);border-radius:4px;font-weight:600;text-decoration:none;font-size:17px;letter-spacing:-.01em;transition:background-color .15s,color .15s}
@media(hover:hover){.chips a:hover{background:var(--ink);color:#fff}}

.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:16px 64px;margin-bottom:52px}.head p{font-size:19px;color:var(--soft);max-width:38ch;margin:0}
.cols,.sheet summary{display:grid;grid-template-columns:1.25fr 1.35fr .8fr 88px 64px;gap:0 24px;align-items:baseline}
.cols{font-size:15px;color:var(--soft);padding:0 16px 12px}.cols span:last-child,.sheet .n{text-align:right}
.sheet details{border-top:1px solid var(--ink)}.sheet details:last-of-type{border-bottom:1px solid var(--ink)}
.sheet summary{list-style:none;padding:19px 16px 20px;cursor:pointer;font-size:18px;min-height:64px;text-decoration:none;font-weight:400;transition:background-color .15s}
.sheet summary::-webkit-details-marker{display:none}
.sheet summary b{font-size:25px;letter-spacing:-.03em;line-height:1.1}
.sheet .n{font-weight:700;font-variant-numeric:tabular-nums;font-size:22px}.sheet .where,.sheet .date{color:var(--soft)}
.sheet [open] summary{background:var(--mark)}.sheet [open] :is(.where,.date){color:var(--ink)}
@media(hover:hover){.sheet details:not([open]) summary:hover{background:#fff6bd}}
.sheet dl{margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px 40px;padding:26px 16px 38px}
dt{font-size:15px;color:var(--soft)}dd{margin:4px 0 0;line-height:1.45}dd+dt{margin-top:16px}
.sheet>.small{margin-top:22px;max-width:none}

.lists{background:var(--ink);color:#fff}.lists .head p{color:#bdb7a8}
.lists a{display:grid;grid-template-columns:1.6fr 1.2fr 240px;gap:4px 32px;align-items:baseline;text-decoration:none;padding:22px 20px 25px;margin:0 -20px;border-top:1px solid #48453c;transition:background-color .15s,color .15s}
.lists b{font-size:clamp(34px,4.6vw,66px);line-height:1;letter-spacing:-.045em}.lists i{font-style:normal;color:var(--mark);text-align:right}
@media(hover:hover){.lists a:hover{background:var(--mark);color:var(--ink)}.lists a:hover i{color:var(--ink)}}
.lists :focus-visible{outline-color:var(--mark)}

.terms{background:var(--model);display:grid;grid-template-columns:1.1fr 1fr;gap:72px 96px;align-items:end}
.cost h2,.price{font-size:clamp(120px,17vw,250px);line-height:.78;letter-spacing:-.07em;margin-left:-.04em}
.cost p,.price+p{font-size:21px;line-height:1.4;margin-top:36px;max-width:32ch}
.seats svg{display:block;width:100%;height:auto;margin-bottom:26px}.seats rect{fill:var(--mark)}.seats .hueco{fill:#8a6a00}
.nope{grid-column:1/-1;border-top:1px solid #bbb4a4;padding-top:36px;display:grid;grid-template-columns:1.1fr 1fr;gap:16px 96px}.nope h3{font-size:clamp(28px,3vw,42px);letter-spacing:-.035em;line-height:1.05}.nope p{margin:0;font-size:19px}
.try{background:var(--mark);display:grid;grid-template-columns:1fr 1fr;gap:40px 96px;align-items:end}.try h2{font-size:clamp(52px,8vw,124px);line-height:.88;letter-spacing:-.06em}.try h2+p{font-size:21px;margin-top:28px}.try .small{color:#4a4212}
@media(hover:hover){.try button:hover{background:#fff}}

.hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:48px 80px;align-items:center;background:var(--model);padding-top:80px}
.hero h1+.lede{margin-top:26px}
.acts{display:flex;flex-wrap:wrap;gap:14px 28px;align-items:center;margin-top:34px}
.card,.join{background:#fff;border-radius:6px;padding:36px;box-shadow:0 24px 60px rgb(60 52 34/.16)}
.card h2,.join h2{font-size:34px;line-height:1.06;letter-spacing:-.035em}.card h2{margin-top:18px}.card h2 a{text-decoration-thickness:2px}
.card .mark{display:table;background:var(--mark);padding:4px 10px 5px;margin-left:-10px;font-size:18px;overflow-wrap:anywhere}
.card .small{margin-top:10px}
dl{margin:0}.card dl{display:grid;gap:18px;margin:24px 0;padding-top:22px;border-top:1px solid var(--line)}
.join .signup{margin-top:24px}
.note-bar{background:var(--ink);color:#fff;padding-top:16px;padding-bottom:16px}

.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:36px 80px;align-items:start}
.row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:16px 48px;padding:30px 0 34px;border-top:1px solid var(--ink)}
.row dl{display:grid;gap:16px}
.row h3{font-size:27px;letter-spacing:-.03em;overflow-wrap:anywhere}
.row .job{margin-top:8px;font-size:18px}.row .small{margin-top:7px}
.tools{display:flex;flex-wrap:wrap;gap:4px 14px}
.score{font-weight:700;color:var(--ink);background:var(--mark);padding:1px 6px}
.wash{background:var(--model)}
.bars{border-collapse:collapse;width:100%}
.bars caption{text-align:left;font-weight:700;font-size:19px;padding-bottom:12px}
.bars th{font-weight:400;text-align:left;padding:6px 16px 6px 0;width:1%;white-space:nowrap}
.bars td{padding:6px 0}.bars td:last-child{width:3em;text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.bars svg{display:block;width:100%;height:28px;color:#fff}.bars tr.now svg,.charts>.bars svg{color:var(--mark)}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px 80px;margin-top:44px;align-items:start}
.min{padding-top:12px}

.offer .price{font-size:clamp(110px,13vw,190px)}
.offer .split{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr)}
.ledger{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px 48px}
.ledger li{padding:14px 0;border-top:1px solid var(--line)}.ledger h3{padding-bottom:16px}
form{margin:0}
.buy{margin-top:32px;max-width:460px}.buy .small{margin-top:14px}
.check{display:flex;gap:12px;align-items:flex-start;margin-bottom:20px;font-size:16px;font-weight:400;line-height:1.45}
.check input{flex:none;width:24px;height:24px;margin:0;accent-color:var(--ink)}
.status{font-weight:700;margin-bottom:16px}
.status[role=alert]{color:var(--warn);margin-top:20px}
.signup{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px 10px;align-items:end}
.pickform{grid-template-columns:repeat(2,minmax(0,1fr))}.pickform button{grid-column:1/-1}
label{font-weight:600;font-size:16px}
.field label{display:block;margin-bottom:7px}
input[type=email],input[type=text],select{width:100%;min-height:56px;padding:10px 14px;border:1.5px solid var(--ink);border-radius:4px;background:#fff;color:var(--ink);font:400 17px/1.2 "Schibsted Grotesk",Arial,sans-serif}
.signup .small{grid-column:1/-1}
.stackform{display:grid;gap:20px;max-width:480px;margin-top:30px}.stackform button{justify-self:start}
.faq{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:44px 80px;margin-top:48px}

.prose{max-width:760px}.prose h1,.single h1{font-size:clamp(40px,5vw,68px)}.prose h1+p,.single h1+p{margin-top:26px;font-size:19px}
.prose h2{font-size:26px;letter-spacing:-.025em;line-height:1.15;margin:46px 0 10px}.prose h2+p{margin-top:0}
.prose ul{list-style:disc;padding-left:22px;margin-top:12px}.prose li+li{margin-top:7px}
.single{max-width:760px;min-height:46vh}
.bar{display:flex;flex-wrap:wrap;gap:14px 28px;align-items:center;margin-top:30px}
.weeks{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:18px}.weeks a,.weeks strong{display:inline-flex;align-items:center;min-height:44px}
.block details summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center;text-decoration:underline;text-underline-offset:4px}
.block h2{font-size:30px;letter-spacing:-.03em}
.block{border-top:1px solid var(--ink);padding:32px 0}.single>p+.block{margin-top:44px}

.foot{padding-top:44px;padding-bottom:44px;font-size:16px;border-top:1px solid var(--line)}
.foot nav{display:flex;flex-wrap:wrap;gap:0 28px;margin-bottom:12px}.foot nav a{display:inline-flex;align-items:center;min-height:44px}
.foot p{color:var(--soft)}

@media(max-width:900px){
:root{--side:20px}
.band{padding-top:76px;padding-bottom:76px}
.top,.top.over{padding:0 20px;min-height:64px;gap:4px 18px}.top .opt{display:none}.brand{font-size:17px}.brand svg{width:23px;height:23px}
.cap{padding:0 14px;min-height:140svh}.cap .txt{width:100%;padding:24px 22px 26px;margin-bottom:calc(20svh + 24px)}
.cap h2{font-size:36px}.cap h2+p{font-size:18px;margin-top:12px}
.cap.primero{padding:80px 20px 14px}.primero .txt{padding:0;margin:0}
.primero h1{font-size:clamp(42px,13vw,64px);line-height:.94}.primero .lead{font-size:18px;margin-top:14px}
.pick{margin:auto -6px 0;padding:16px}.chips{gap:7px;margin-top:11px}.chips a{padding:8px 13px;min-height:46px;font-size:16px}
.tag{font-size:13.5px;padding:7px 10px}.tag b{font-size:15.5px}.slip{font-size:15.5px;padding:12px 15px 14px;width:264px}.slip b{font-size:18px}
.terms,.try,.nope,.hero,.split,.offer .split,.charts,.faq,.ledger,.row{grid-template-columns:minmax(0,1fr)}
.head{margin-bottom:34px}.head p{font-size:18px}
.cols{display:none}
.sheet summary{grid-template-columns:minmax(0,1fr) auto;gap:3px 14px;padding:15px 12px 16px;margin:0 -12px;font-size:16px}.sheet summary b{font-size:22px}.sheet .n{grid-area:1/2}.sheet .job{grid-column:1/-1}.sheet .date{text-align:right}
.sheet dl{grid-template-columns:minmax(0,1fr);gap:18px;padding:20px 0 28px}
.lists a{grid-template-columns:minmax(0,1fr);padding:18px 20px 20px}.lists i{text-align:left}.lists b{font-size:38px;margin-bottom:4px}
.terms,.try{gap:52px}.cost h2{font-size:clamp(120px,40vw,200px)}
.hero{padding-top:52px;gap:40px}.lede{font-size:19px}.card,.join{padding:24px 22px}
.row{gap:20px}.offer .price{font-size:clamp(110px,36vw,170px)}
}
@media(max-width:560px){
.signup{grid-template-columns:minmax(0,1fr)}.signup button,.buy button,.buy .btn,.hero .acts .btn{width:100%}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{.top,.foot,form,.bar{display:none}}
`.trim();
