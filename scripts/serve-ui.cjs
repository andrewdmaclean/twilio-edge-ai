// Dependency-free local display server. Phone/game services are configured separately.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createGameModel } = require('./game-model.cjs');
const { playCommand } = require('./play-turn.cjs');
const { createMockSync } = require('./mock-sync.cjs');
const { buildReport, misses } = require('./eval-report.cjs');
const { createReviewQueue } = require('./review-queue.cjs');
const { describe } = require('../games/shared/commands');
const model = createGameModel();
const sync = createMockSync();
const reviews = createReviewQueue();
let busy = false;
const root = path.resolve(__dirname, '../assets');
const files = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ...['style.css', 'config.js', 'state.js', 'app.js', 'preview.js', 'playback.js'].map(file => [`/ui/${file}`, [`ui/${file}`, file.endsWith('.css') ? 'text/css' : 'text/javascript']]),
  // The model report is local-only: it lives outside assets/ so it is never deployed.
  ['/report', ['../local-ui/report.html', 'text/html']], ['/local/report.js', ['../local-ui/report.js', 'text/javascript']], ['/local/report.css', ['../local-ui/report.css', 'text/css']],
]);
function json(res, code, body) {res.writeHead(code, {'Content-Type':'application/json', 'Cache-Control':'no-store'});res.end(JSON.stringify(body));}
async function readJson(req, res) {
  if (!(req.headers['content-type']||'').startsWith('application/json')) {json(res,415,{error:'Send JSON.'});return null;}
  let body='';
  try {
    for await (const chunk of req) {body+=chunk;if(Buffer.byteLength(body)>4096) {json(res,413,{error:'Request too long.'});return null;}}
    const parsed=JSON.parse(body);
    if (parsed && typeof parsed==='object') return parsed;
  } catch {}
  json(res,400,{error:'Invalid JSON.'});return null;
}
const validSession=s=>typeof s==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(s);
const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  if (route.startsWith('/api/preview')) {
    // The debug endpoint is local-only and accepts only this display's browser origin.
    const host=req.headers.host || '';
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || (req.headers.origin && req.headers.origin !== `http://${host}`)) return json(res,403,{error:'Preview requests must come from this local display.'});
    if (route==='/api/preview' && req.method==='GET') return json(res,200,{enabled:true,model:model.name,modelMetadata:model.metadata,transport:'mock-sync'});
    if (route==='/api/preview/events' && req.method==='GET') {
      const room=new URL(req.url,'http://localhost').searchParams.get('room');
      try {sync.room(room);} catch(error) {return json(res,400,{error:error.message});}
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
      res.write(': local mock Sync\n\n');
      const unsubscribe=sync.subscribe(room,event=>res.write(`data: ${JSON.stringify(event)}\n\n`));
      const heartbeat=setInterval(()=>res.write(': heartbeat\n\n'),15000);
      res.on('close',()=>{clearInterval(heartbeat);unsubscribe();});
      return;
    }
    // Model report: summaries of saved benchmark files only. No model runs here.
    if (route==='/api/preview/report' && req.method==='GET') return json(res,200,{...buildReport(),flags:reviews.list().length});
    if (route==='/api/preview/report/misses' && req.method==='GET') {
      const q=new URL(req.url,'http://localhost').searchParams,out=misses(q.get('section'),q.get('label'));
      return out?json(res,200,out):json(res,404,{error:'No saved report for that model yet.'});
    }
    if (route==='/api/preview/flags' && req.method==='GET') return json(res,200,{file:path.relative(path.resolve(__dirname,'..'),reviews.file),flags:reviews.list().slice(-50).reverse()});
    if (route==='/api/preview/flag' && req.method==='POST') {
      const body=await readJson(req,res);if(!body)return;
      if(!validSession(body.session)||(body.note!==undefined&&(typeof body.note!=='string'||body.note.length>300)))return json(res,400,{error:'Provide the preview session and an optional note of up to 300 characters.'});
      const entry=reviews.flag(body.session,body.note);
      return entry?json(res,200,{saved:true,file:path.relative(path.resolve(__dirname,'..'),reviews.file)}):json(res,404,{error:'No recent command to flag in this room.'});
    }
    if (route!=='/api/preview/command' || req.method!=='POST') return json(res,404,{error:'Not found'});
    if (busy) return json(res,429,{error:'The model is handling a command. Try again shortly.'});
    const body=await readJson(req,res);if(!body)return;
    if (!['tanks','machine'].includes(body.game) || typeof body.text!=='string' || !body.text.trim() || body.text.length>300 || !validSession(body.session)) return json(res,400,{error:'Provide a game, preview session, and a command of 1–300 characters.'});
    // Recheck after reading the body so concurrent requests cannot enter inference together.
    if(busy)return json(res,429,{error:'The model is handling a command. Try again shortly.'});
    let session;
    try {session=sync.room(body.session);} catch(error) {return json(res,400,{error:error.message});}
    busy=true;
    const start=performance.now();
    const before=structuredClone(session.states[body.game]);
    const publish=event=>sync.publish(body.session,event);
    publish({state:{...before,phase:'parsing',title:'Listening to your move.',detail:'The model is translating your command.'},activity:{game:body.game,text:body.text.slice(0,200),label:'INPUT'}});
    try {
      const result=await model.infer(body.game,body.text.trim(),before);
      publish({activity:{game:body.game,text:describe(result.call),label:'AI UNDERSTOOD'}});
      let outcome;
      if(result.validation.kind==='call') {
        outcome=await playCommand({state:before,call:result.call,model,publish});
      } else {
        outcome={state:before,detail:result.validation.question || 'No game command detected.',applied:false};
        publish({state:before,activity:{game:body.game,text:outcome.detail.slice(0,200),label:'COMMAND FEEDBACK'}});
      }
      reviews.remember(body.session,{game:body.game,text:body.text.trim(),before,raw:result.raw,call:result.call,validation:result.validation,
        applied:outcome.applied,detail:outcome.detail,after:outcome.state,opponent:outcome.opponent??null,model:model.metadata});
      json(res,200,{...result,...outcome,revision:sync.room(body.session).revision,model:model.name,modelMetadata:model.metadata,ms:Math.round(performance.now()-start)});
    } catch(error) {
      // Parsing errors leave the player's previous board intact and unlock every display.
      publish({state:before,activity:{game:body.game,text:error.message.slice(0,200),label:'MODEL ERROR'}});
      json(res,503,{error:error.message});
    }
    finally {busy=false;}
    return;
  }
  const file = files.get(new URL(req.url, 'http://localhost').pathname);
  if (!file || !['GET','HEAD'].includes(req.method)) { res.writeHead(404); res.end('Not found'); return; }
  fs.readFile(path.join(root, file[0]), (err, bytes) => {
    if (err) { res.writeHead(500); res.end('Unable to load display'); return; }
    res.writeHead(200, {'Content-Type':`${file[1]}; charset=utf-8`, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
    res.end(req.method === 'HEAD' ? undefined : bytes);
  });
});
const port = Number(process.env.UI_PORT || 3001);
server.listen(port, '127.0.0.1', () => console.log(`Phone Arcade display: http://localhost:${port}`));

for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{model.close();server.close();process.exit(0);});
