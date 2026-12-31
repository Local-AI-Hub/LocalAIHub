// Run with Node. The child uses a detached Electron renderer, never a desktop window.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const os=require('node:os'),net=require('node:net'),https=require('node:https');
if(!process.versions.electron){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hub-phone-ipc-'));
  try{
    const run=require('node:child_process').spawnSync(require('electron'),
      ['--disable-gpu','--in-process-gpu','--user-data-dir='+temp,__filename,...process.argv.slice(2)],{stdio:'inherit',timeout:60000,windowsHide:true});
    if(run.error)throw run.error;
    process.exitCode=run.status??1;
  }finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});}
}else{
  const {app,ipcMain,WebContentsView}=require('electron');
  app.disableHardwareAcceleration();
  app.whenReady().then(test).then(()=>app.exit(0),error=>{
    console.error('Phone IPC verification failed',error.name,error.code,
      error.stack?.split('\n').filter(l=>l.trim().startsWith('at ')).slice(0,4));
    app.exit(1);
  });
  async function test(){
    const archive=process.argv.find(arg=>arg.endsWith('.asar'));
    const base=archive?path.resolve(archive,'electron'):path.resolve(__dirname,'../electron');
    const load=require('module').createRequire(path.join(base,'main.js'));
    const main=fs.readFileSync(path.join(base,'main.js'),'utf8');
    const start=main.indexOf('async function withPlainEnglishErrors(');
    const end=main.indexOf('\n}',main.indexOf('function registerIpcHandlers()'))+2;
    assert(start>=0&&end>start);
    const server=load('./companion/server');
    const address='127.0.0.1',device=server.random(),secret=server.random();
    const proof=server.hash(secret);
    let saved={devices:[]},fail='read',host;
    const storage={
      read(){if(fail==='read')throw Error(secret);return saved;},
      write(value){if(fail==='write')throw Error(secret);saved=structuredClone(value);}
    };
    // Run production registration and error handling. Replace only the network
    // inventory, vault and unrelated services. Electron owns both IPC endpoints.
    vm.runInNewContext('let phone;\n'+main.slice(start,end)+'\nregisterIpcHandlers();',{
      ipcMain,notifyModelChange(){},humanizeError:load('./services/configService').humanizeError,
      require(id){
        if(id==='./services/editorProjectService')return {};
        if(id==='./companion/dashboard')return {live:()=>({call:async()=>({})})};
        if(id==='./companion/server')return {create:({api})=>host=server.create({
          storage,api,interfaces:()=>[{address,name:'Test adapter'}],allowed:ip=>ip===address
        })};
        return load(id);
      }
    });
    // The restricted Windows test runner cannot start a sandboxed Chromium child.
    // Only the empty in-memory test page runs here. Never load remote content.
    const view=new WebContentsView({webPreferences:{sandbox:false,preload:path.join(base,'preload.js'),contextIsolation:true,nodeIntegration:false}});
    const wc=view.webContents;
    await wc.loadURL('data:text/html,<title>IPC</title>');
    const phone=(...args)=>wc.executeJavaScript('window.localAIHub.phone(...'+JSON.stringify(args)+')');
    async function ok(...args){
      const result=await phone(...args);
      assert(result.ok);
      const raw=JSON.stringify(result);
      for(const s of [secret,proof,'PRIVATE KEY','BEGIN CERTIFICATE'])assert(!raw.includes(s));
      return result.data;
    }
    async function denied(pattern,...args){
      const result=await phone(...args);
      assert(!result.ok&&!result.data&&!JSON.stringify(result).includes(secret));
      assert(pattern.test(result.message));
    }
    await denied(/unlock phone credentials/,'state');
    fail='';
    const state=await ok('state');
    assert(!state.endpoint&&state.adapters[0].address===address);
    await denied(/adapter/,'enable');
    await denied(/adapter/,'enable',{address:'8.8.8.8',port:8347});
    await denied(/1024/,'enable',{address,port:80});
    await denied(/1024/,'enable',{address,port:'8347'});
    await denied(/Invalid/,'enable',null);
    const blocker=net.createServer();
    await new Promise((resolve,reject)=>blocker.once('error',reject).listen(0,address,resolve));
    const port=blocker.address().port;
    const options={address,port};
    await denied(/already in use/,'enable',options);
    assert(!saved.identity);
    await new Promise(r=>blocker.close(r));
    fail='write';
    await denied(/save protected/,'enable',options);
    assert(!saved.identity);
    fail='';
    assert.equal((await ok('enable',options)).endpoint,'https://'+address+':'+port);
    const invitation=await ok('invite');
    assert(invitation.matrix.length>20);
    const challenge=invitation.invite.split('|')[3];
    function post(route,body){
      return new Promise((resolve,reject)=>{
        const payload=JSON.stringify(body);
        const req=https.request({host:address,port,agent:false,ca:saved.identity.cert,path:'/v1/'+route,method:'POST',
          headers:{'content-type':'application/json','content-length':Buffer.byteLength(payload),'x-device':device,authorization:'Bearer '+secret}},
          res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
        req.on('error',reject);req.end(payload);
      });
    }
    assert.equal(await post('pair',{challenge,device,proof,name:'Test phone'}),202);
    const pending=await ok('state');
    assert(!pending.invite&&pending.pending.device===device&&pending.pending.code===proof.slice(0,8));
    await denied(/pending/,'approve',{device:server.random()});
    await denied(/permissions/,'approve',{device,paid:'true'});
    const approved=await ok('approve',{device,media:true,run:true,paid:false,models:true});
    assert.deepEqual(approved.devices[0].scopes,['read','media','run','models']);
    assert.equal(await post('status',{}),200);
    for(const scope of ['inputs','blenderInstall','toolInstall']){
      assert((await ok(scope,{device,enabled:true})).devices[0].scopes.includes(scope));
      assert(!(await ok(scope,{device,enabled:false})).devices[0].scopes.includes(scope));
    }
    assert((await ok('capture',{device,enabled:true})).devices[0].scopes.includes('capture'));
    assert(!(await ok('capture',{device,enabled:false})).devices[0].scopes.includes('capture'));
    await denied(/paired phone/,'revoke',{});
    assert.equal((await ok('revoke',{device})).devices.length,0);
    assert.equal(await post('status',{}),403);
    assert(!(await ok('disable')).endpoint);
    saved.identity.cert=secret;
    host.stop();
    // Fresh host loads the deliberately invalid certificate from disposable storage.
    const bad=server.create({storage,interfaces:()=>[{address}],api:{}});
    await assert.rejects(bad.control('enable',options),e=>e.message.includes('HTTPS certificate')&&!e.message.includes(secret));
    wc.close();
    console.log('Electron preload, IPC, main registration, HTTPS pairing, permissions, revoke and diagnostics passed.');
  }
}
