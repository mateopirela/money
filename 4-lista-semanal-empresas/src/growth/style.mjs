export const CSS = `
@font-face{font-family:Archivo;src:url(/archivo.woff2) format("woff2");font-weight:400 900;font-stretch:62% 100%;font-display:swap}
:root{color-scheme:light dark;--bg:light-dark(#fff,#0d1a1f);--ink:light-dark(#10242b,#e9f2f4);--soft:light-dark(#4a6068,#a3b7be);--glass:light-dark(#b5dae4,#173945);--shine:light-dark(#c6e4ec,#1d4552);--line:light-dark(#c9d8dd,#2b444d);--wash:light-dark(#eef6f8,#13262d);--red:#d3260f;--redtext:light-dark(#b91f0a,#ff8a75);--btn:light-dark(#10242b,#e9f2f4);--btnink:light-dark(#fff,#0d1a1f)}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:400 17px/1.55 Archivo,"Helvetica Neue",Arial,sans-serif;overflow-x:clip}
.band{padding:clamp(40px,6vw,84px) max(20px,calc((100vw - 1160px)/2))}
.wash{background:var(--wash)}
h1,h2,h3{margin:0;line-height:1.08;text-wrap:balance;font-weight:750;letter-spacing:-.015em}
h1{font-size:clamp(34px,4.7vw,56px)}
h2{font-size:clamp(27px,3.1vw,38px)}
h3{font-size:20px;line-height:1.25;letter-spacing:0}
p{margin:0;max-width:66ch}
p+p,h2+p,h1+p{margin-top:16px}
a{color:inherit;text-underline-offset:3px}
ul{margin:0;padding:0;list-style:none}
small,.small{font-size:14.5px;color:var(--soft)}
:focus-visible{outline:3px solid var(--redtext);outline-offset:3px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:var(--bg);padding:10px 14px;z-index:9}
.top{display:flex;flex-wrap:wrap;gap:4px 28px;align-items:center;padding:14px max(20px,calc((100vw - 1160px)/2));background:var(--glass)}
.top.plain{background:var(--bg);border-bottom:1px solid var(--line)}
.top a{text-decoration:none;display:inline-flex;align-items:center;min-height:44px}
.top a:hover{text-decoration:underline}
.brand{font-weight:800;font-size:20px;margin-right:auto}
.brand svg{width:26px;height:26px;margin-right:9px}

.window{background:linear-gradient(112deg,var(--glass) 0 46%,var(--shine) 46% 54%,var(--glass) 54% 58%,var(--shine) 58% 61%,var(--glass) 61%);padding-top:clamp(20px,3vw,40px)}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.02fr);gap:clamp(32px,5vw,72px);align-items:center}
.hero .lede{font-size:19px;line-height:1.5}
.acts{display:flex;flex-wrap:wrap;gap:12px 22px;align-items:center;margin-top:28px}
.btn,button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:50px;padding:10px 22px;border:0;border-radius:5px;background:var(--btn);color:var(--btnink);font:700 17px/1.2 Archivo,Arial,sans-serif;text-decoration:none;cursor:pointer}
.btn:hover,button:hover{background:var(--red);color:#fff}
button.quiet{background:none;color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--ink)}
button.quiet:hover{background:var(--ink);color:var(--bg)}

.note-bar{background:light-dark(#10242b,#e9f2f4);color:light-dark(#fff,#0d1a1f);padding-block:16px}
.window,.offer{--soft:light-dark(#2f464e,#b9ccd2)}
.hang{display:block;width:62%;height:auto;margin:0 auto -1px;color:var(--ink)}
.sign{background:var(--red);color:#fff;border-radius:16px;padding:9px;box-shadow:0 22px 34px -18px rgb(6 30 38/.55)}
.sign>div{border:3px solid #fff;border-radius:9px;padding:clamp(16px,2.4vw,26px) clamp(16px,2.6vw,30px)}
.hiring{display:block;font-stretch:62%;font-weight:900;font-size:clamp(58px,8.3vw,112px);line-height:.84;text-transform:uppercase;letter-spacing:-.005em}
.sign .role{display:block;margin-top:14px;padding-top:13px;border-top:3px solid #fff;font-stretch:78%;font-weight:800;font-size:clamp(24px,2.7vw,34px);line-height:1.08;overflow-wrap:anywhere}
.sign .by{display:block;margin-top:9px;font-size:17px;line-height:1.4}
.note{background:light-dark(#fff,#0d1a1f);border-radius:0 0 6px 6px;margin:0 clamp(12px,2.6vw,30px);padding:20px clamp(16px,2.4vw,26px) 22px;box-shadow:0 14px 26px -18px rgb(6 30 38/.5)}
.note dt,.row dt{font-size:14.5px;color:var(--soft)}
.note dl,.row dl{margin:0;display:grid;gap:12px}
.note dd,.row dd{margin:2px 0 0;line-height:1.45}
.cap{margin:12px clamp(12px,2.6vw,30px) 0;font-size:14.5px}

.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:28px clamp(32px,6vw,88px);align-items:start}
.row{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1.5fr);gap:14px clamp(24px,4vw,56px);padding:26px 0;border-top:1px solid var(--line)}
.row:first-child{border-top:3px solid var(--ink)}
.row h3{font-size:23px;overflow-wrap:anywhere}
.row .job{margin-top:5px}
.row .small{margin-top:6px}
.tools{display:flex;flex-wrap:wrap;gap:4px 14px}
.score{font-weight:750}

.bars{border-collapse:collapse;width:100%}
.bars caption{text-align:left;font-weight:700;padding-bottom:10px}
.bars th{font-weight:400;text-align:left;padding:7px 14px 7px 0;width:1%;white-space:nowrap}
.bars td{padding:7px 0}
.bars td:last-child{width:3em;text-align:right;font-weight:700;font-variant-numeric:tabular-nums}
.bars svg{display:block;width:100%;height:22px;color:light-dark(#2f7f95,#6db9cd)}
.bars tr.now svg{color:var(--red)}
.charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px clamp(32px,6vw,88px);margin-top:36px;align-items:start}
.min{padding-top:10px}

.offer{background:var(--glass)}
.price{font-stretch:62%;font-weight:900;font-size:clamp(84px,11vw,140px);line-height:.82;letter-spacing:-.01em}
.price+p{margin-top:14px;font-size:19px}
.ledger{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px clamp(24px,4vw,56px)}
.ledger li{padding:11px 0;border-top:1px solid light-dark(#7fb2c0,#2f5b69);line-height:1.45}
.ledger h3{padding-bottom:12px}
form{margin:0}
.buy{margin-top:26px;max-width:460px}
.check{display:flex;gap:12px;align-items:flex-start;margin-bottom:18px;font-size:16px;font-weight:400;line-height:1.45}
.check input{flex:none;width:24px;height:24px;margin:0;accent-color:var(--red)}
.buy .small{margin-top:12px}
.status{border-left:0;font-weight:700;margin-bottom:14px}

.signup{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;max-width:560px;align-items:end}
.signup.pick{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 14px}.pick button{justify-self:start}
label{font-weight:650;font-size:16px}
.field label{display:block;margin-bottom:6px}
input[type=email],input[type=text],select{width:100%;min-height:50px;padding:10px 13px;border:1.5px solid light-dark(#5d747c,#7f979f);border-radius:5px;background:var(--bg);color:var(--ink);font:400 17px/1.2 Archivo,Arial,sans-serif}
.signup .small{grid-column:1/-1}
.stack>*+*{margin-top:18px}
.stackform{display:grid;gap:18px;max-width:460px;margin-top:26px}
.stackform button{justify-self:start}

.faq{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:32px clamp(32px,6vw,88px);margin-top:32px}
.faq h3{margin-bottom:8px}

.rack{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:44px 26px;margin-top:8px}
.tag{grid-column:span 2;display:flex;flex-direction:column;text-decoration:none;color:#fff}
.tag:nth-child(n+4){grid-column:span 3}
.tag>svg{display:block;width:160px;height:auto;margin:0 auto -1px;color:var(--ink)}
.tag>span{flex:1;background:var(--red);border-radius:12px;padding:7px;display:flex;box-shadow:0 18px 28px -18px rgb(6 30 38/.55)}
.tag>span>span{flex:1;border:2.5px solid #fff;border-radius:7px;padding:16px 18px 15px;display:flex;flex-direction:column;gap:12px}
.tag b{font-stretch:66%;font-weight:900;font-size:clamp(34px,3.6vw,46px);line-height:.9;text-transform:uppercase}
.tag i{font-style:normal;font-size:16px;line-height:1.4;margin-top:auto}
.tag:hover>span{background:#b91f0a}
.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px clamp(24px,4vw,56px);margin-top:32px}
.steps li{border-top:3px solid var(--ink);padding-top:14px}
.steps h3{margin-bottom:8px}

.prose{max-width:760px}
.prose h2{font-size:24px;margin:40px 0 10px}
.prose ul{list-style:disc;padding-left:22px;margin-top:12px}
.prose li+li{margin-top:7px}
.single{max-width:720px;min-height:52vh}
.bar{display:flex;flex-wrap:wrap;gap:14px 28px;align-items:center;margin-top:24px}
.weeks{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:14px}
.weeks a,.weeks strong{display:inline-flex;align-items:center;min-height:44px}
details summary{cursor:pointer;font-weight:700;min-height:44px;display:flex;align-items:center;text-decoration:underline;text-underline-offset:3px}
details[open] summary{margin-bottom:8px}
.single .block{margin-top:32px}.single .block+.block{margin-top:0}
.block{border-top:1px solid var(--line);padding:28px 0}

.foot{background:light-dark(#10242b,#081114);color:#dbe8ec;padding-block:36px;font-size:15.5px}
.foot nav{display:flex;flex-wrap:wrap;gap:0 24px;margin-bottom:14px}
.foot nav a{display:inline-flex;align-items:center;min-height:44px}
.foot p{color:#a9bfc6}

@media(max-width:860px){
.hero,.split,.charts,.faq,.ledger{grid-template-columns:minmax(0,1fr)}
.hiring{font-size:clamp(66px,21vw,130px)}.hiring.long{font-size:clamp(48px,17.5vw,112px)}
.row{grid-template-columns:minmax(0,1fr)}
.rack{grid-template-columns:repeat(2,minmax(0,1fr));gap:34px 18px}.tag,.tag:nth-child(n+4){grid-column:span 1}
.steps{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:560px){
body{font-size:16.5px}
.signup,.signup.pick{grid-template-columns:minmax(0,1fr)}
.signup button,.buy button,.hero .btn{width:100%}
.rack{grid-template-columns:minmax(0,1fr)}
.tag b{font-size:44px}
.top .opt{display:none}
}
@media print{.top,.foot,form,.bar{display:none}}
`.trim();
