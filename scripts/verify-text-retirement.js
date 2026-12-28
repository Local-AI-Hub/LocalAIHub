const fs=require('fs-extra'),assert=require('node:assert/strict'),path=require('path');
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'text-model-'));
function stub(name,exports){
 const id=require.resolve('../electron/services/'+name);
 require.cache[id]={id,filename:id,loaded:true,exports};
}
stub('credentialService',{resolveProviderCredential:async()=>({apiKey:'mock'}),maskSecret:()=>''});
stub('configService',{getAppPaths:()=>({root,configRoot:root}),ensureStorage:async()=>({root,configRoot:root}),humanizeError:e=>e.message});
stub('logService',{createLogger:()=>({info:async()=>{},warn:async()=>{}})});
let sent=[];
global.fetch=async(url,options)=>{
 if(url.endsWith('/models'))return Response.json({data:['gpt-4o-mini','gpt-4.1-nano','gpt-6-luna','gpt-5.4-mini'].map(id=>({id}))});
 sent.push(JSON.parse(options.body));
 return Response.json({choices:[{message:{role:'assistant',content:'test'}}]});
};
async function main(){
 const p=require('../electron/services/providerService');
 const settings=path.join(root,'provider-connections.json');
 await fs.writeJson(settings,{version:1,providers:{openai:{selectedModel:'gpt-4o-mini'}}});
 const list=()=>p.listProviderModels({providerId:'openai'});
 const chat=(model,id='openai')=>p.chatWithProvider(id,{model,messages:[{role:'user',content:'Test'}],cloudInference:{maxOutputTokens:512,temperature:.2,topP:.9}});
 const cutoff=Date.UTC(2027,0,14);
 Date.now=()=>cutoff-1;
 assert.equal((await list()).selectedModel,'gpt-4o-mini');
 Date.now=()=>cutoff;
 const after=await list();
 assert(!after.selectedModel&&after.notice.includes('gpt-6-luna'));
 assert.equal(after.models[0].id,'gpt-6-luna');
 assert(after.models.some(m=>m.id==='gpt-4.1-nano'));
 assert.equal((await fs.readJson(settings)).providers.openai.selectedModel,'gpt-4o-mini');
 await assert.rejects(chat('gpt-4o-mini'),/retired/);
 await chat('gpt-6-luna');await chat('other','groq');
 assert.equal(sent.length,2);
 assert.equal(sent[0].max_completion_tokens,512);
 for(const k of ['max_tokens','temperature','top_p'])assert(!Object.hasOwn(sent[0],k));
 assert.equal(sent[1].max_tokens,512);assert.equal(sent[1].top_p,.9);
 console.log('Offline retirement, selection and provider request checks passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.remove(root));
