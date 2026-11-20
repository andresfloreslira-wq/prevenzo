// Piezas de interfaz del botón de emergencia compartidas por la app (panic.js, views/alertas.js)
// y la página pública del QR (alerta.js): estilos, mosaicos, "Qué hacer ahora", llamadas y sirena.
import { html, mount } from './util.js';
import { ALERT_TYPES, PHONES, SEVERITIES, guideFor, shareText } from './alert-guide.js';

export const STATUS = {
  activa: ['Activa', 'crit', 'Nadie ha confirmado todavía'],
  recibida: ['Recibida', 'warn', 'Alguien ya la recibió'],
  en_atencion: ['En atención', 'info', 'Alguien va en camino'],
  cerrada: ['Cerrada', 'ok', 'Emergencia terminada'],
};

const CSS = `
.pz-fab{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:25;display:flex;align-items:center;gap:6px;
  background:#d0212b;color:#fff;border:0;border-radius:999px;padding:8px 13px 8px 10px;font:800 12px/1 var(--f-display);letter-spacing:.05em;text-transform:uppercase;
  box-shadow:0 4px 12px rgba(150,0,16,.4);cursor:pointer;-webkit-tap-highlight-color:transparent;min-height:44px}
@media (max-width:700px){.pz-fab{padding:0;width:52px;height:52px;justify-content:center;font-size:0;gap:0}.pz-fab .i{font-size:24px!important}}
.pz-fab::before{content:"";position:absolute;inset:-4px;border-radius:999px;border:2px solid rgba(208,33,43,.3);animation:pz-ring 2.4s ease-out infinite;pointer-events:none}
.pz-fab .i{font-size:17px;line-height:1}
.pz-fab:active{transform:scale(.97)}
.pz-fab:focus-visible{outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 6px #d0212b}
@keyframes pz-ring{0%{transform:scale(.92);opacity:1}100%{transform:scale(1.25);opacity:0}}
body:has(.drawer) .pz-fab{display:none}
.app:has(.pz-fab) .main{padding-bottom:80px}
.pz-sendbar{position:sticky;bottom:0;margin:0 -16px;padding:10px 16px calc(12px + env(safe-area-inset-bottom,0px));background:linear-gradient(to bottom,transparent,var(--bg) 22%)}

.pz-sheet{position:fixed;inset:0;z-index:40;background:var(--bg);overflow:auto;-webkit-overflow-scrolling:touch}
.pz-bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:10px;background:#d0212b;color:#fff;padding:calc(10px + env(safe-area-inset-top,0px)) 16px 10px}
.pz-bar b{font:800 20px/1.1 var(--f-display);letter-spacing:.04em;text-transform:uppercase}
.pz-bar button{all:unset;cursor:pointer;padding:8px 12px;border:2px solid rgba(255,255,255,.7);border-radius:999px;font-weight:700;font-size:13px}
.pz-body{max-width:680px;margin:0 auto;padding:16px 16px calc(28px + env(safe-area-inset-bottom,0px))}
.pz-q{font:700 18px/1.2 var(--f-body);margin:4px 0 12px}
.pz-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.pz-tile{all:unset;box-sizing:border-box;cursor:pointer;background:var(--surface);border:2px solid var(--line);border-radius:14px;padding:12px;min-height:92px;
  display:flex;flex-direction:column;justify-content:center;gap:6px;font-weight:700;font-size:15px;line-height:1.2;color:var(--fg);-webkit-tap-highlight-color:transparent}
.pz-tile .i{font-size:30px;line-height:1}
.pz-tile:hover{border-color:#d0212b}
.pz-tile:focus-visible{outline:3px solid #d0212b;outline-offset:2px}
.pz-tile[aria-pressed="true"]{border-color:#d0212b;background:#fdeaea;color:#7a0d14}
@media (min-width:700px){.pz-tiles{grid-template-columns:repeat(4,minmax(0,1fr))}}
.pz-chosen{display:flex;align-items:center;gap:10px;background:var(--surface);border:2px solid #d0212b;border-radius:12px;padding:10px 12px;margin-bottom:14px}
.pz-chosen .i{font-size:28px}.pz-chosen b{flex:1;font-size:16px}
.pz-chosen button{all:unset;cursor:pointer;color:var(--accent);font-weight:600;font-size:13px;padding:6px}
.pz-sevs{display:grid;gap:8px;margin-bottom:16px}
.pz-sev{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:12px;border:2px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--surface);color:var(--fg)}
.pz-sev .dot{width:18px;height:18px;border-radius:50%;flex-shrink:0;border:3px solid var(--line)}
.pz-sev b{display:block;font-size:16px}.pz-sev span{font-size:12px;color:var(--muted)}
.pz-sev[data-k="leve"] .dot{background:#f2b705;border-color:#f2b705}.pz-sev[data-k="grave"] .dot{background:#ef6c00;border-color:#ef6c00}.pz-sev[data-k="fatal"] .dot{background:#b00020;border-color:#b00020}
.pz-sev[aria-pressed="true"][data-k="leve"]{border-color:#c99700;background:#fff6d6;color:#4d3a00}
.pz-sev[aria-pressed="true"][data-k="grave"]{border-color:#ef6c00;background:#ffe9d6;color:#5a2600}
.pz-sev[aria-pressed="true"][data-k="fatal"]{border-color:#b00020;background:#b00020;color:#fff}.pz-sev[aria-pressed="true"][data-k="fatal"] span{color:#ffd9de}
.pz-sev[aria-pressed="true"] span{color:inherit;opacity:.85}
.pz-sev[aria-pressed="true"][data-k="fatal"] .dot{border-color:#fff}
.pz-sev:focus-visible{outline:3px solid #d0212b;outline-offset:2px}
.pz-field{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted);margin-bottom:12px}
.pz-field select,.pz-field input,.pz-field textarea{width:100%;padding:11px;border:1px solid var(--line);background:var(--surface);border-radius:8px;color:var(--fg);font-size:16px}
.pz-more{border:1px solid var(--line);border-radius:12px;background:var(--surface);margin-bottom:14px}
.pz-more summary{cursor:pointer;padding:12px 14px;font-weight:600;list-style:none}.pz-more summary::-webkit-details-marker{display:none}
.pz-more summary::after{content:" ▾";color:var(--muted)}.pz-more[open] summary::after{content:" ▴"}
.pz-more .in{padding:0 14px 4px}
.pz-gps{font-size:12px;color:var(--muted);margin:0 0 12px;display:flex;gap:6px;align-items:center}
.pz-gps.ok{color:var(--ok)}
.pz-send{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;text-align:center;padding:20px 12px;background:#d0212b;color:#fff;border-radius:14px;
  font:800 22px/1 var(--f-display);letter-spacing:.07em;text-transform:uppercase;box-shadow:0 6px 18px rgba(150,0,16,.35)}
.pz-send:disabled{background:#9aa5a1;box-shadow:none;cursor:default}
.pz-send:focus-visible{outline:3px solid var(--fg);outline-offset:3px}
.pz-err{color:var(--crit);font-weight:600;margin:10px 0 0}

.pz-state{border-radius:12px;padding:12px 14px;margin-bottom:14px;font-weight:600;display:flex;gap:10px;align-items:flex-start}
.pz-state .i{font-size:22px;line-height:1}
.pz-state.ok{background:#dff3e4;color:#1d5a2c}.pz-state.off{background:#fff1cf;color:#5e4000}.pz-state.err{background:#fde3e1;color:#8f1d17}
.pz-guide{background:var(--surface);border:2px solid #d0212b;border-radius:14px;padding:14px 16px;margin-bottom:14px}
.pz-guide h2{font:800 18px/1.1 var(--f-display);text-transform:uppercase;letter-spacing:.04em;color:#d0212b;margin:0 0 10px}
.pz-guide ol{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:8px;font-size:15px;line-height:1.35}
.pz-guide li::marker{font-weight:800;color:#d0212b}
.pz-proto h2{display:flex;justify-content:space-between;align-items:center}.pz-proto h2 .n{font:600 13px var(--f-mono);color:var(--muted)}
.pz-checks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pz-checks label{display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line);border-radius:10px;cursor:pointer;font-size:15px;line-height:1.3;background:var(--bg)}
.pz-checks input{width:22px;height:22px;flex-shrink:0;margin:0;accent-color:#1f9d55}
.pz-checks small{display:block;font-size:11px;color:var(--muted);margin-top:3px}
.pz-checks li.on label{border-color:#1f9d55;background:var(--ok-soft)}.pz-checks li.on span{color:var(--ok)}
.pz-h{font:700 13px var(--f-body);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:16px 0 8px}
.pz-calls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pz-call{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:12px 6px;border-radius:12px;background:#17211e;color:#fff;text-decoration:none;text-align:center;min-height:74px}
.pz-call b{font:800 26px/1 var(--f-display)}.pz-call span{font-size:11px;line-height:1.2;opacity:.9}
.pz-call.c{background:var(--accent);color:var(--accent-fg)}.pz-call.c b{font-size:15px;font-family:var(--f-body)}
.pz-calls.wide{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.pz-wa{display:flex;align-items:center;gap:8px;padding:12px 14px;border-radius:12px;background:#1f9d55;color:#fff;text-decoration:none;font-weight:700;margin-bottom:8px}
.pz-wa span{font-weight:400;font-size:12px;opacity:.9;margin-left:auto}
.pz-wa.ghost{background:transparent;color:#1f7a45;border:2px solid #1f9d55}

.pz-siren{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px 20px calc(24px + env(safe-area-inset-bottom,0px));
  color:#fff;text-align:center;background:#b3001b;animation:pz-flash 1s steps(1) infinite;overflow:auto}
@keyframes pz-flash{50%{background:#e3001f}}
@media (prefers-reduced-motion:reduce){.pz-siren{animation:none}.pz-fab::before{animation:none}}
.pz-siren .big{font-size:64px;line-height:1;animation:pz-shake .5s ease-in-out infinite alternate}
@keyframes pz-shake{to{transform:rotate(12deg) scale(1.08)}}
.pz-siren h2{font:800 34px/1 var(--f-display);letter-spacing:.06em;margin:0;text-transform:uppercase}
.pz-siren .t{font:700 22px/1.2 var(--f-body);max-width:560px}
.pz-siren .m{font-size:15px;opacity:.95;max-width:560px}
.pz-siren .acts{display:grid;gap:10px;width:min(420px,100%);margin-top:10px}
.pz-siren button,.pz-siren a{all:unset;box-sizing:border-box;cursor:pointer;text-align:center;padding:16px;border-radius:14px;font:800 18px/1 var(--f-display);letter-spacing:.05em;text-transform:uppercase}
.pz-siren .a1{background:#fff;color:#b3001b}.pz-siren .a2{background:#17211e;color:#fff}.pz-siren .a3{border:2px solid rgba(255,255,255,.8);font-size:15px}
.pz-siren .mute{font-size:12px;opacity:.85}

.pz-st{display:inline-flex;align-items:center;gap:6px;font-weight:700;border-radius:999px;padding:4px 12px;font-size:13px}
.pz-st.crit{background:#d0212b;color:#fff}.pz-st.warn{background:var(--warn-soft);color:var(--warn)}.pz-st.info{background:var(--info-soft);color:var(--info)}.pz-st.ok{background:var(--ok-soft);color:var(--ok)}
.pz-st.crit::before{content:"";width:8px;height:8px;border-radius:50%;background:#fff;animation:pz-blink 1s steps(1) infinite}
@keyframes pz-blink{50%{opacity:0}}
.pz-list{display:flex;flex-direction:column}
.pz-row{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:10px;align-items:center;padding:12px 4px;border-top:1px solid var(--line)}
.pz-row:first-child{border-top:0}.pz-row:hover .t{text-decoration:underline}.pz-row:focus-visible{outline:2px solid var(--accent)}
.pz-row .i{font-size:28px;text-align:center}.pz-row .t{font-weight:600}.pz-row .m{font-size:12px;color:var(--muted)}
.pz-row .r{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.pz-detail{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:900px){.pz-detail{grid-template-columns:minmax(0,1fr)}}
.pz-hero{border-radius:14px;padding:16px;background:var(--surface);border:2px solid var(--line);margin-bottom:12px}
.pz-hero.crit{border-color:#d0212b}
.pz-hero .ty{display:flex;gap:12px;align-items:center}.pz-hero .ty .i{font-size:40px}
.pz-hero .ty b{font:700 22px/1.15 var(--f-display);text-transform:uppercase;display:block}
.pz-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:12px}
.pz-kv div{border:1px solid var(--line);border-radius:8px;padding:7px 10px;min-width:0;overflow-wrap:anywhere}.pz-kv b{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600}
.pz-acts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0}
.pz-acts .btn{padding:14px 10px;font-weight:700;font-size:15px;border-radius:10px}
.pz-acts .go{background:#d0212b;color:#fff;border-color:#d0212b}.pz-acts .full{grid-column:1/-1}
.pz-photo{max-width:100%;max-height:340px;border-radius:10px;border:1px solid var(--line);display:block}
.pz-tl{list-style:none;margin:0;padding:0;position:relative}
.pz-tl li{display:grid;grid-template-columns:52px 26px minmax(0,1fr);gap:6px;align-items:start;padding:6px 0;font-size:13px}
.pz-tl time{font:500 12px var(--f-mono);color:var(--muted);padding-top:3px;text-align:right}
.pz-tl .d{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:13px;background:var(--surface-2)}
.pz-tl .x{color:var(--muted);font-size:12px}
.pz-tl li.ack .d{background:var(--ok-soft)}.pz-tl li.esc .d{background:var(--warn-soft)}.pz-tl li.new .d{background:#fdeaea}
.pz-next{background:var(--warn-soft);color:var(--warn);border-radius:8px;padding:8px 10px;font-size:13px;margin:8px 0}

.pz-flowwrap{display:flex;flex-direction:column;gap:14px}
.pz-flow{display:flex;align-items:stretch;flex-wrap:wrap;row-gap:10px}
.pz-node{border:2px solid var(--line);border-radius:12px;padding:9px 11px;background:var(--surface);width:200px;font-size:12px;line-height:1.35}
.pz-node b{display:block;font-size:13px;margin-bottom:3px}
.pz-node.start{border-color:#d0212b;background:#fdeaea;color:#5f0a10}.pz-node.end{border-color:var(--ok);background:var(--ok-soft);color:var(--ok);width:150px}
.pz-node.lv1{border-color:#ef6c00}.pz-node.lv2{border-color:#c99700}.pz-node.lv3{border-color:#6b4fbb}
.pz-node ul{margin:0;padding-left:16px}
.pz-node .ch{color:var(--muted);font-size:11px}
.pz-arr{display:flex;flex-direction:column;align-items:center;justify-content:center;width:86px;padding:0 4px;color:var(--muted);font-size:11px;text-align:center;line-height:1.2}
.pz-arr::before{content:"";display:block;width:100%;height:2px;background:currentColor;margin-bottom:-6px}
.pz-arr::after{content:"▶";font-size:12px;align-self:flex-end;margin-right:-6px;margin-top:-1px}
.pz-arr span{margin-top:8px}
@media (max-width:700px){.pz-flow{flex-direction:column;align-items:stretch}.pz-node,.pz-node.end{width:auto}
  .pz-arr{width:auto;flex-direction:row;padding:4px 0 4px 22px;justify-content:flex-start;gap:8px;min-height:28px}
  .pz-arr::before{width:2px;height:28px;margin:0}.pz-arr::after{content:"▼";margin:0 0 0 -15px;align-self:flex-end}.pz-arr span{margin:0}}
.pz-rule{border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px;background:var(--surface)}
.pz-rule-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
.pz-rule-h input[type=text]{flex:1;min-width:180px;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);font-weight:600}
.pz-conds{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:10px}
.pz-conds fieldset{border:1px solid var(--line);border-radius:8px;padding:6px 10px 8px;margin:0;min-width:0}
.pz-conds legend{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:0 4px}
.pz-conds label{display:flex;gap:6px;align-items:center;font-size:13px;padding:2px 0}
.pz-level{border-left:4px solid #ef6c00;padding:8px 10px;margin:8px 0;background:var(--bg);border-radius:0 8px 8px 0}
.pz-level.l2{border-left-color:#c99700}.pz-level.l3{border-left-color:#6b4fbb}
.pz-level-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-weight:600;margin-bottom:6px}
.pz-level-h input{width:70px;padding:6px;border:1px solid var(--line);border-radius:6px;background:var(--surface)}
.pz-rcp{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:5px 0;border-top:1px dashed var(--line);font-size:13px}
.pz-rcp:first-of-type{border-top:0}.pz-rcp .n{flex:1;min-width:150px;font-weight:500}
.pz-rcp label{display:flex;gap:4px;align-items:center;font-size:12px}
.pz-add{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.pz-add select{padding:6px;border:1px solid var(--line);border-radius:6px;background:var(--surface);max-width:100%}
.pz-contacts{display:flex;flex-direction:column;gap:8px}
.pz-contact{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:6px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--surface)}
.pz-contact input:not([type=checkbox]){width:100%;padding:7px;border:1px solid var(--line);border-radius:6px;background:var(--bg)}
.pz-contact .f{grid-column:1/-1;display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);align-items:center}
@media (max-width:700px){.pz-contact{grid-template-columns:minmax(0,1fr)}}
.pz-qrs{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.pz-qrcard{border:1px solid var(--line);border-radius:12px;padding:12px;background:var(--surface);display:flex;flex-direction:column;gap:8px}
.pz-qrcard .q{width:150px;height:150px;align-self:center}.pz-qrcard .q svg{width:100%;height:100%}
.pz-qrcard .u{font:11px var(--f-mono);word-break:break-all;color:var(--muted)}
.pz-chan{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}

/* Persona afectada (lista con búsqueda) y hora del evento */
.pz-pick{position:relative;margin-bottom:12px}
.pz-pick [hidden],.pz-plist[hidden]{display:none!important}
.pz-pick .pz-field{margin-bottom:0}
.pz-plist{list-style:none;margin:4px 0 0;padding:4px;position:absolute;left:0;right:0;z-index:3;max-height:300px;overflow:auto;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 26px rgba(0,0,0,.18)}
.pz-plist li{padding:10px 10px;border-radius:8px;cursor:pointer;display:flex;flex-direction:column;gap:2px;font-size:15px;color:var(--fg)}
.pz-plist li small{font-size:12px;color:var(--muted)}
.pz-plist li[aria-selected="true"],.pz-plist li:hover{background:#fdeaea;color:#5f0a10}
.pz-plist li.o{border-top:1px solid var(--line);margin-top:4px;font-weight:600}
.pz-plist li.h{cursor:default;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:6px 10px 2px;background:none}
.pz-plist li.e{cursor:default;color:var(--muted);background:none}
.pz-wcard{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;align-items:start;border:2px solid #d0212b;border-radius:12px;padding:10px 12px;background:var(--surface)}
.pz-wcard b{font-size:16px}.pz-wcard dl{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:6px;margin:4px 0 0}
.pz-wcard dl div{border:1px solid var(--line);border-radius:8px;padding:5px 8px;min-width:0;overflow-wrap:anywhere}
.pz-wcard dt{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}.pz-wcard dd{margin:0;font-weight:600;font-size:14px}
.pz-wcard button{all:unset;cursor:pointer;color:var(--accent);font-weight:600;font-size:13px;padding:4px 6px}
.pz-ro{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;border:1px dashed var(--line);border-radius:12px;padding:10px 12px;margin:0 0 14px;background:var(--surface-2,var(--surface))}
.pz-ro div{min-width:0}.pz-ro .w{grid-column:1/-1}.pz-ro b{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600}
.pz-ro span{font-weight:600;font-size:14px}.pz-ro .pz-gps{margin:0;font-weight:500}.pz-ro p{grid-column:1/-1;margin:2px 0 0;font-size:12px;color:var(--muted)}
.pz-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.pz-links a{font-size:12px;font-weight:600;padding:3px 8px;border:1px solid var(--line);border-radius:999px;background:var(--surface);text-decoration:none}
.pz-row2{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:10px}
@media (max-width:420px){.pz-row2{grid-template-columns:minmax(0,1fr)}}
.pz-note{font-size:12px;color:var(--muted);margin:-6px 0 12px}
.pz-enroll{display:block;margin-top:16px;text-align:center;font-size:13px;color:var(--accent);font-weight:600;background:none;border:0;cursor:pointer;width:100%;padding:8px}

/* Botón de emergencia sin sesión (pantalla de ingreso) */
.pz-devbtn{position:fixed;left:16px;right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:30;max-width:520px;margin:0 auto;display:flex;flex-direction:column;align-items:center;gap:4px;
  background:#d0212b;color:#fff;border:0;border-radius:18px;padding:16px 14px;cursor:pointer;box-shadow:0 8px 24px rgba(150,0,16,.45);-webkit-tap-highlight-color:transparent}
.pz-devbtn b{font:800 26px/1 var(--f-display);letter-spacing:.08em;text-transform:uppercase}
.pz-devbtn span{font-size:12px;opacity:.92}
.pz-devbtn::before{content:"";position:absolute;inset:-5px;border-radius:22px;border:3px solid rgba(208,33,43,.35);animation:pz-ring 2.4s ease-out infinite;pointer-events:none}
.pz-devbtn:focus-visible{outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 6px #d0212b}
@media (prefers-reduced-motion:reduce){.pz-devbtn::before{animation:none}}
body:has(.pz-devbtn) .login{padding-bottom:130px}
.pz-devq{position:fixed;left:16px;right:16px;bottom:calc(100px + env(safe-area-inset-bottom,0px));z-index:30;max-width:520px;margin:0 auto;background:#fff1cf;color:#5e4000;border-radius:10px;padding:8px 12px;font-size:13px;font-weight:600;text-align:center}
.pz-devfoot{margin-top:18px;padding-top:12px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);text-align:center}
.pz-devfoot button{all:unset;cursor:pointer;color:var(--accent);font-weight:600;margin-left:4px}

/* Bitácora del trabajador (detalle de la alerta) */
.pz-bita{background:var(--surface);border:2px solid var(--line);border-radius:14px;padding:14px 16px;margin-bottom:14px}
.pz-bita.bad{border-color:#ef6c00}
.pz-bita h2{font:800 16px/1.1 var(--f-display);text-transform:uppercase;letter-spacing:.04em;margin:0 0 4px;display:flex;justify-content:space-between;gap:8px;align-items:center}
.pz-bita ul{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.pz-bita li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:8px;align-items:start;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);font-size:14px}
.pz-bita li .i{font-size:18px;line-height:1.2}.pz-bita li small{display:block;color:var(--muted);font-size:12px;margin-top:2px}
.pz-bita li.falta{border-color:#ef6c00;background:var(--warn-soft)}.pz-bita li.ok{border-color:var(--ok-soft)}
.pz-devlist{width:100%;min-width:0;border-collapse:collapse;font-size:13px}
.pz-devlist th,.pz-devlist td{text-align:left;padding:8px 6px;border-top:1px solid var(--line);vertical-align:top}
.pz-devlist th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);border-top:0}
@media (max-width:640px){.pz-devlist,.pz-devlist tbody{display:block;width:100%;min-width:0}.pz-devlist thead{display:none}.pz-devlist tr{display:block;border-top:1px solid var(--line);padding:6px 0}.pz-devlist td{display:block;border:0;padding:2px 0}}

.pz-pub{max-width:640px;margin:0 auto;padding:0 0 28px}
.pz-pub .pz-body{padding-top:12px}
.pz-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
`;

export function ensureCss() {
  if (document.getElementById('panic-css')) return;
  const s = document.createElement('style');
  s.id = 'panic-css';
  s.textContent = CSS;
  document.head.append(s);
}

export const tilesHtml = (selected = '') => html`<div class="pz-tiles" role="group" aria-label="Tipo de emergencia">${ALERT_TYPES.map((t) => html`
  <button class="pz-tile" type="button" data-type="${t.key}" aria-pressed="${t.key === selected}"><span class="i" aria-hidden="true">${t.icon}</span>${t.label}</button>`)}</div>`;

export const severityHtml = (selected = '') => html`<div class="pz-sevs" role="group" aria-label="Gravedad">${SEVERITIES.map((s) => html`
  <button class="pz-sev" type="button" data-sev="${s.key}" data-k="${s.key}" aria-pressed="${s.key === selected}"><span class="dot" aria-hidden="true"></span><span><b>${s.label}</b><span>${s.hint}</span></span></button>`)}</div>`;

const telHref = (p) => `tel:${String(p).replace(/[^0-9+]/g, '')}`;

// Botones "Llamar": los de emergencia del tipo, y luego los contactos de la empresa.
export function callsHtml(type, severity, contacts = []) {
  const { phones } = guideFor(type, severity);
  return html`<div class="pz-calls">${phones.map((p) => html`<a class="pz-call" href="${telHref(p.number)}"><b>${p.number}</b><span>${p.icon} ${p.label}</span></a>`)}</div>
    ${contacts.length ? html`<div class="pz-calls wide" style="margin-top:8px">${contacts.map((c) => html`<a class="pz-call c" href="${telHref(c.phone)}"><b>📞 ${c.name}</b><span>${c.role_label ? `${c.role_label} · ` : ''}${c.phone}</span></a>`)}</div>` : ''}`;
}

export const waHref = (phone, msg) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  const to = /^9\d{8}$/.test(digits) ? `56${digits}` : digits;
  return `https://wa.me/${to}?text=${encodeURIComponent(msg)}`;
};

export function whatsappHtml(contacts, info) {
  const msg = shareText(info);
  return html`${contacts.map((c) => html`<a class="pz-wa" href="${waHref(c.phone, msg)}" target="_blank" rel="noopener"><span aria-hidden="true">💬</span> ${c.name}<span>${c.role_label ?? c.phone}</span></a>`)}
    <a class="pz-wa ghost" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener"><span aria-hidden="true">💬</span> Compartir en un chat o grupo<span>elige en WhatsApp</span></a>`;
}


// ───────────── Persona afectada: lista desplegable con búsqueda ─────────────
// workers: [{ id, full_name, rut_fmt?, job_title?, site_id?, site_name? }]. En la página pública no viene el RUT.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const digits = (s) => String(s ?? '').replace(/[^0-9kK]/g, '').toLowerCase();

export const personPickerHtml = ({ label = '¿Quién está afectado?', placeholder = 'Buscar por nombre o RUT…' } = {}) => html`<div class="pz-pick" id="pz-pick">
  <label class="pz-field" id="pz-pq-l">${label}<input id="pz-pq" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="pz-plist" autocomplete="off" placeholder="${placeholder}"></label>
  <ul class="pz-plist" id="pz-plist" role="listbox" hidden></ul>
  <div class="pz-wcard" id="pz-wcard" hidden></div>
  <label class="pz-field" id="pz-other" hidden style="margin-top:8px">Nombre de la persona (otra persona o externo)<input id="pz-aff" maxlength="160" autocomplete="off" placeholder="Ej.: Juan Pérez, subcontrato"></label>
</div>`;

const workerCard = (w, { showRut }) => html`<b>${w.full_name}</b><button type="button" data-pick-clear>Cambiar</button>
  <dl>${showRut && w.rut_fmt ? html`<div><dt>RUT</dt><dd>${w.rut_fmt}</dd></div>` : ''}<div><dt>Cargo</dt><dd>${w.job_title || '—'}</dd></div>
  ${w.site_name !== undefined ? html`<div><dt>Trabaja en</dt><dd>${w.site_name || 'Sin obra asignada'}</dd></div>` : ''}</dl>`;

// Conecta la lista: getWorkers() se lee en cada búsqueda (la lista puede llegar después). onChange(sel):
// sel = { worker } | { other: true } | null. getSiteId() ordena primero a quienes trabajan en la obra elegida.
export function wirePersonPicker(root, { getWorkers, getSiteId = () => '', showRut = true, onChange = () => {} }) {
  const q = root.querySelector('#pz-pq');
  const list = root.querySelector('#pz-plist');
  const card = root.querySelector('#pz-wcard');
  const other = root.querySelector('#pz-other');
  const label = root.querySelector('#pz-pq-l');
  let opts = [];
  let active = -1;
  const sel = { value: null };
  const open = (on) => { list.hidden = !on; q.setAttribute('aria-expanded', String(on)); };
  const paint = () => {
    const term = fold(q.value.trim());
    const dig = digits(q.value);
    const site = getSiteId();
    let ws = (getWorkers() ?? []).filter((w) => !term || fold(w.full_name).includes(term) || (showRut && dig.length >= 3 && digits(w.rut_fmt).includes(dig)) || fold(w.job_title).includes(term));
    ws = [...ws.filter((w) => site && w.site_id === site), ...ws.filter((w) => !site || w.site_id !== site)];
    const here = site ? ws.filter((w) => w.site_id === site).length : 0;
    const shown = ws.slice(0, 60);
    opts = [...shown.map((w) => ({ w })), { other: true }];
    active = Math.min(active, opts.length - 1);
    const row = (o, i) => (o.other
      ? html`<li class="o" role="option" id="pz-o${i}" data-i="${i}" aria-selected="${i === active}">➕ Otra persona / externo<small>Escribir el nombre</small></li>`
      : html`<li role="option" id="pz-o${i}" data-i="${i}" aria-selected="${i === active}">${o.w.full_name}<small>${[showRut ? o.w.rut_fmt : null, o.w.job_title, o.w.site_name].filter(Boolean).join(' · ')}</small></li>`);
    mount(list, html`${here ? html`<li class="h" aria-hidden="true">En esta obra</li>` : ''}${shown.map((w, i) => html`${here && i === here ? html`<li class="h" aria-hidden="true">Otras obras</li>` : ''}${row({ w }, i)}`)}
      ${!shown.length ? html`<li class="e" aria-hidden="true">${(getWorkers() ?? []).length ? 'Nadie con ese nombre.' : 'Sin lista de trabajadores en este celular.'}</li>` : ''}${row({ other: true }, opts.length - 1)}`);
    if (active >= 0) q.setAttribute('aria-activedescendant', `pz-o${active}`); else q.removeAttribute('aria-activedescendant');
  };
  const choose = (o) => {
    open(false);
    if (o.other) {
      sel.value = { other: true };
      other.hidden = false; card.hidden = true;
      const aff = other.querySelector('input');
      if (!aff.value && q.value.trim() && !/^\d/.test(q.value.trim())) aff.value = q.value.trim();
      aff.focus();
    } else {
      sel.value = { worker: o.w };
      mount(card, workerCard(o.w, { showRut }));
      card.hidden = false; other.hidden = true; label.hidden = true;
    }
    onChange(sel.value);
  };
  q.addEventListener('focus', () => { paint(); open(true); });
  q.addEventListener('input', () => { active = 0; paint(); open(true); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) { paint(); open(true); } active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; paint(); list.querySelector(`#pz-o${active}`)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && active >= 0) choose(opts[active]); }
    else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); open(false); }
  });
  q.addEventListener('blur', () => setTimeout(() => { if (!root.contains(document.activeElement) || document.activeElement !== q) open(false); }, 150));
  list.addEventListener('pointerdown', (e) => e.preventDefault()); // que el clic no cierre la lista antes de elegir
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) choose(opts[Number(li.dataset.i)]); });
  card.addEventListener('click', (e) => {
    if (!e.target.closest('[data-pick-clear]')) return;
    sel.value = null; card.hidden = true; label.hidden = false; q.value = ''; onChange(null); q.focus();
  });
  return {
    get value() {
      if (sel.value?.worker) return { worker_id: sel.value.worker.id, affected: sel.value.worker.full_name };
      const txt = (sel.value?.other ? other.querySelector('input').value : q.value).trim();
      return txt ? { affected: txt } : {};
    },
  };
}

// ───────────── Hora del evento ─────────────
const pad2 = (n) => String(n).padStart(2, '0');
export const hhmmNow = (d = new Date()) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
// Hora y ubicación de solo lectura en el formulario de aviso (las fija el sistema).
export const readonlyHtml = (time) => html`<div class="pz-ro" aria-label="Hora y ubicación (automáticas)">
  <div><b>Hora del evento</b><span>${time} · al enviar</span></div>
  <div><b>Obra</b><span id="pz-ro-site">—</span></div>
  <div class="w"><b>Ubicación</b><span class="pz-gps" id="pz-gps"></span></div>
  <p>🔒 La hora y la ubicación se registran solas. Si hay un error, solo el administrador puede corregirlas.</p></div>`;

// Foto liviana para que quepa en la cola sin señal (y en el límite de la página pública).
export async function compressPhoto(file, { maxSide = 1280, quality = 0.7, maxChars = Infinity } = {}) {
  if (!file?.type?.startsWith('image/')) throw new Error('El archivo no es una imagen.');
  const bitmap = await createImageBitmap(file);
  let side = maxSide;
  let q = quality;
  for (let i = 0; i < 6; i++) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', q);
    if (data.length <= maxChars) { bitmap.close?.(); return data; }
    side = Math.round(side * 0.75);
    q = Math.max(0.35, q - 0.08);
  }
  bitmap.close?.();
  return null;
}

// GPS sin bloquear: entrega lo que haya en ~5 s (o null).
export function locate(timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    setTimeout(() => end(null), timeoutMs + 300);
    navigator.geolocation.getCurrentPosition(
      (p) => end({ lat: Number(p.coords.latitude.toFixed(6)), lon: Number(p.coords.longitude.toFixed(6)), accuracy: Math.round(p.coords.accuracy ?? 0) }),
      () => end(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 120000 },
    );
    return undefined;
  });
}

const R = 6371;
export function nearestSite(sites, pos) {
  if (!pos) return null;
  let best = null;
  for (const s of sites) {
    if (s.lat === null || s.lat === undefined || s.lon === null || s.lon === undefined) continue;
    const dLat = ((s.lat - pos.lat) * Math.PI) / 180;
    const dLon = ((s.lon - pos.lon) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((pos.lat * Math.PI) / 180) * Math.cos((s.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    const km = 2 * R * Math.asin(Math.sqrt(a));
    if (!best || km < best.km) best = { site: s, km };
  }
  return best && best.km < 25 ? best.site : null;
}

export const ago = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'recién';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
};
export const hhmm = (iso) => new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });

// ───────────── Sirena (WebAudio, sin archivos) ─────────────
// El navegador solo deja sonar audio después de un toque: se "desbloquea" con el primer clic en la página.
export const siren = {
  ctx: null, osc: null, gain: null, timer: null, vib: null,
  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) this.ctx = new AC();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch { /* sin audio */ }
  },
  get ready() { return Boolean(this.ctx && this.ctx.state === 'running'); },
  start() {
    this.unlock();
    if (navigator.vibrate) {
      // Sin un toque previo en la página el navegador bloquea la vibración (y lo anota como error en la consola).
      const pulse = () => { if (navigator.userActivation?.hasBeenActive === false) return; try { navigator.vibrate([900, 250, 900, 250, 900]); } catch { /* sin vibración */ } };
      pulse();
      clearInterval(this.vib);
      this.vib = setInterval(pulse, 3500);
    }
    if (!this.ctx || this.osc) return;
    try {
      const c = this.ctx;
      this.gain = c.createGain();
      this.gain.gain.value = 0.0001;
      this.gain.connect(c.destination);
      this.osc = c.createOscillator();
      this.osc.type = 'sawtooth';
      this.osc.connect(this.gain);
      this.osc.start();
      const sweep = () => {
        const t = c.currentTime;
        const f = this.osc.frequency;
        f.cancelScheduledValues(t);
        f.setValueAtTime(620, t);
        f.linearRampToValueAtTime(1450, t + 0.55);
        f.linearRampToValueAtTime(620, t + 1.1);
        this.gain.gain.cancelScheduledValues(t);
        this.gain.gain.setValueAtTime(0.28, t);
      };
      sweep();
      this.timer = setInterval(sweep, 1100);
    } catch { this.stop(); }
  },
  stop() {
    clearInterval(this.timer); this.timer = null;
    clearInterval(this.vib); this.vib = null;
    if (navigator.userActivation?.hasBeenActive !== false) { try { navigator.vibrate?.(0); } catch { /* sin vibración */ } }
    try { this.osc?.stop(); } catch { /* ya detenido */ }
    try { this.osc?.disconnect(); this.gain?.disconnect(); } catch { /* ya desconectado */ }
    this.osc = null; this.gain = null;
  },
};

export { PHONES };
