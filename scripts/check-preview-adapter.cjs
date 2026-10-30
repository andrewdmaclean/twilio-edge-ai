// Run the existing real-model checks sequentially against an isolated, explicitly configured preview.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
async function main(){
  const base=process.env.UI_URL||'http://localhost:3002',report=process.argv[2];
  if(!report||fs.existsSync(report))throw new Error('Supply a new report path.');
  const result={createdAt:new Date().toISOString(),url:base,checks:[]};
  const save=()=>{fs.mkdirSync(path.dirname(report),{recursive:true});fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n');};
  for(const script of ['check-machine-controls.cjs','check-opponent-behavior.cjs','check-preview-sync.cjs']){
    const check={script,stdout:'',stderr:''};result.checks.push(check);
    check.exitCode=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,[path.join(__dirname,script)],{env:{...process.env,UI_URL:base}});
      child.stdout.on('data',bytes=>{check.stdout+=bytes;process.stdout.write(bytes);});
      child.stderr.on('data',bytes=>{check.stderr+=bytes;process.stderr.write(bytes);});
      child.once('error',reject);child.once('exit',resolve);
    });save();
  }
  result.preview=await(await fetch(base+'/api/preview')).json();
  result.pass=result.checks.every(c=>c.exitCode===0)&&result.preview.modelMetadata?.adapter.status==='loaded';save();
  assert.equal(result.preview.modelMetadata?.management,'managed');
  assert.equal(result.preview.modelMetadata?.adapter.status,'loaded');
  assert.equal(result.preview.modelMetadata?.opponent?.name,'TWILL');
  assert.equal(result.preview.modelMetadata?.opponent?.route,'separate-model');
  assert.equal(result.preview.modelMetadata?.opponent?.adapter?.status,'none');
  assert.equal(result.preview.modelMetadata?.opponent?.loaded,true);
  const html=await(await fetch(base+'/')).text();
  assert.match(html,/TWILL \/ YOUR RIVAL/);
  assert.equal(result.pass,true,'Some live checks failed; see '+report);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
