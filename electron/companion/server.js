const os = require('os');
const https = require('https');
const crypto = require('crypto');
const {validate,token} = require('./protocol');
const {issue,vault} = require('./identity');
const random=()=>crypto.randomBytes(32).toString('base64url');
const hash=s=>crypto.createHash('sha256').update(s).digest('base64url');
const privateIP=ip=>require('net').isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function adapters(){
  return Object.entries(os.networkInterfaces()).flatMap(([name,entries])=>
    entries.filter(e=>!e.internal&&privateIP(e.address)&&e.cidr).map(({address,cidr,mac})=>({name,address,cidr,mac})));
}
function local(ip,adapter){
  const bits=Number(adapter.cidr.split('/')[1]);
  const subnet=s=>s.split('.').reduce((n,b)=>n*256+Number(b),0) >>> (32-bits);
  return privateIP(ip)&&bits>=8&&bits<=32&&subnet(ip)===subnet(adapter.address);
}
function create({storage,interfaces=adapters,allowed=local,now=Date.now,api,profile}={}){
  let data;
  try{
    storage ??= vault();
    data=storage.read();
    if(!Array.isArray(data.devices))throw Error();
  }catch{
    throw Error('Windows could not unlock phone credentials. Restart Hub under the Windows account that paired this PC.');
  }
  let reason="",generation=0;
  let listener,adapter,endpoint,pin,challenge,pending,starting=false,timer;
  const sockets=new Set(), limits=new Map();
  function availableAdapters(){
    try{return interfaces();}
    catch{throw Error('Could not list network adapters. Check your Windows network connection and reopen Settings.');}
  }
  function current(){
    try{return availableAdapters().some(a=>['address','name','cidr','mac'].every(k=>adapter?.[k]===a[k]));}
    catch{return false;}
  }
  // A lease belongs to one listener, independent of the next-start preference.
  // No profile lookups on the media path. Never renew after a stall or sleep.
  let lease,probe;
  const freshness=5000;
  function loseTrust(){
    reason='Phone access stopped. The trusted Private network changed or could not be verified. Check Windows network settings and enable HTTPS again.';
    stop();
    return false;
  }
  function fresh(server){
    if(!server||listener!==server)return false;
    if(!lease)return true;
    const elapsed=now()-lease.wall;
    return (elapsed>=0&&elapsed<freshness&&performance.now()-lease.tick<freshness)||loseTrust();
  }
  function monitor(server,expected){
    const active=lease={expected,wall:now(),tick:performance.now()};
    async function refresh(){
      if(lease!==active||!fresh(server))return;
      let result;
      try{result=await trusted(adapter,expected.port,probe);}catch{}
      if(lease!==active||!fresh(server))return;
      if(result?.match!==expected.match||!current())return loseTrust();
      active.wall=now();
      active.tick=performance.now();
      schedule();
    }
    function schedule(){
      clearTimeout(active.expiry);
      active.expiry=setTimeout(()=>{if(lease===active)loseTrust();},freshness);
      active.next=setTimeout(refresh,1500);
    }
    schedule();
  }
  function openProbe(){
    if(profile)return {read:()=>profile(adapter),close(){}};
    try{return require('./privateNetwork').openProbe(adapter);}
    catch{throw Error('Cannot verify the Windows network. Check the Private network profile and PowerShell access.');}
  }
  function stop(){
    if(lease){
      clearTimeout(lease.next);
      clearTimeout(lease.expiry);
      lease=null;
    }
    probe?.close();
    probe=null;
    generation++;
    clearInterval(timer);
    listener?.close();
    listener=challenge=pending=endpoint=adapter=null;
    for(const s of sockets)s.destroy();
    limits.clear();
    api.close?.();
  }
  function save(next=data){
    try{storage.write(next);data=next;}catch{stop(); throw Error('Could not save protected phone settings. Check free space and write access to your Windows profile.');}
  }
  // The journal belongs to one approval, even if a revoked device ID is reused.
  // Scope edits retain its identity. Only the job's original completion can close it.
  function finish(journal,item,status,version){
    if(item.status!=='running'||!data.devices.some(d=>d.journal===journal))return;
    item.status=status==='cancelled'?'canceled':status;
    if(status==='failed')item.issue={tool:'Setup or verification failed. Check disk space and the desktop installer log.',model:'Download or integrity check failed. Check catalog access and disk space.',pipeline:'Execution failed. Review the failed step on the PC.'}[item.kind];
    item.eventId=++journal.cursor;
    item.time=now();
    if(item.kind==='tool'&&status==='completed'&&/^\d+\.\d+(\.\d+)?$/.test(version))item.version=version;
    save();
  }
  for(const d of data.devices){
    for(const item of d.journal?.items||[]){
      if(item.status==='running')finish(d.journal,item,'interrupted');
    }
  }
  function begin(d,kind,id,name){
    if(!data.devices.includes(d))throw Error();
    const journal=d.journal??={cursor:0,ack:0,items:[]};
    const item={kind,id,name,status:'running',time:now()};
    journal.items=[item,...journal.items].slice(0,64);
    save();
    const complete=(status,version)=>{
      try{finish(journal,item,status,version);}catch{/* save already stopped the listener */}
    };
    complete.progress=p=>{
      if(item.status!=='running')return;
      for(const k of ['percent','receivedBytes','totalBytes'])if(Number.isFinite(p?.[k])&&p[k]>=0&&(k!=='percent'||p[k]<=100))item[k]=Math.floor(p[k]);
    };
    return complete;
  }
  function revoke(device){
    save({...data,devices:data.devices.filter(d=>d.device!==device)});
    for(const s of sockets)if(s.device===device)s.destroy();
    api.clear?.(device);
  }
  function limit(key,max){
    let bucket=limits.get(key);
    if(!bucket||bucket.until<=now()){
      if(limits.size>512)throw Error();
      limits.set(key,bucket={count:0,until:now()+60000});
    }
    if(++bucket.count>max)throw Error();
  }
  async function handle(req,res,server){
    const s=req.socket;
    let status=400;
    function send(code,result){
      if(!fresh(server))return s.destroy();
      const bytes=Buffer.from(JSON.stringify(result));
      if(bytes.length>1600000)throw Error();
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store',Connection:'close'});
      res.end(bytes);
    }
    try{
      if(!fresh(server)||!allowed(s.remoteAddress,adapter)||req.headers.host!==endpoint.slice(8)||
        req.method!=='POST'||req.headers.origin||req.headers['content-type']!=='application/json'||
        !/^\/v1\/[a-zA-Z]+$/.test(req.url)||!(Number(req.headers['content-length'])<=(['/v1/chunk','/v1/inputChunk'].includes(req.url)?700000:req.url==='/v1/prepare'?409600:4096)))throw Error();
      const route=req.url.slice(4);
      status=429;
      limit(s.remoteAddress,6300);
      if(route!=='download'&&!['chunk','inputChunk'].includes(route))limit('actions:'+s.remoteAddress,240);
      if(['chunk','inputChunk','prepare'].includes(route)){
        const owner=data.devices.find(d=>d.device===req.headers['x-device']);
        const bearer=req.headers.authorization?.slice(7);
        status=403;
        if(!owner?.scopes.includes(route==='chunk'?'capture':route==='prepare'?'run':'inputs')||!token(bearer)||hash(bearer)!==owner.proof)throw Error();
      }
      if(route==='pair')limit('pair',10);
      status=400;
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      if(s.destroyed||!fresh(server)||!current())throw Error();
      const args=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      const scope=validate(route,args);
      status=403;
      if(scope==='public'){
        if(!challenge||challenge.until<=now()||challenge.value!==args.challenge||
           data.devices.some(d=>d.device===args.device))throw Error();
        challenge=null;
        pending={...args,until:now()+90000,ip:s.remoteAddress};
        return send(202,{pending:true});
      }
      const [scheme,secret]=String(req.headers.authorization||'').split(' ');
      const d=data.devices.find(x=>x.device===req.headers['x-device']);
      if(scheme!=='Bearer'||!token(secret)||!d||
        !crypto.timingSafeEqual(Buffer.from(d.proof),Buffer.from(hash(secret)))||!d.scopes.includes(scope))throw Error();
      s.device=d.device;
      if(route==='modelPreview'){status=429;limit('mesh:'+d.device,8);status=403;}
      if(route==='download'){
        status=429;
        limit('chunks:'+d.device,6000);
        status=403;
      }
      const guard=()=>{if(s.destroyed||!fresh(server)||!data.devices.includes(d))throw Error();};
      if(route==='clock'&&!d.clockKey){d.clockKey=random();save();}
      if(args.seq!==undefined){
        if(args.seq<=d.seq)return send(409,{error:'Request already processed. Refresh status.'});
        d.seq=args.seq;
      }
      if(args.seq||!d.lastSeen||now()-d.lastSeen>=60000){d.lastSeen=now();save();}
      if(route==='ack'){
        const j=d.journal;
        if(!j||args.cursor>j.cursor)throw Error();
        if(args.cursor>j.ack){j.ack=args.cursor;save();}
        return send(200,{ack:j.ack});
      }
      if(route==='unpair'){
        s.device=null;
        revoke(d.device);
        return send(200,{removed:true});
      }
      status=route==='preview'?415:422;
      if(route==='finish'||route==='inputFinish')s.setTimeout(180000);
      const value=await api.call(route,args,d,guard,(kind,id,name)=>{guard();return begin(d,kind,id,name);});
      guard();
      send(200,route==='status'?{...value,scopes:d.scopes,seq:d.seq,jobs:d.journal?.items||[],ack:d.journal?.ack||0}:value);
    }catch{
      if(!res.headersSent&&!s.destroyed)send(status,{error:({415:'Frame unavailable. Refresh the media list or save the original file.',403:'Access denied. Check pairing and permissions.',429:'Too many requests. Wait a minute.',422:'Unavailable. Refresh or check the desktop.'})[status]||'Invalid companion request.'});
    }
  }
  async function trusted(a,port,probe){
    const cert=new crypto.X509Certificate(data.identity.cert);
    if(data.identity.address!==a.address||!cert.checkIP(a.address)||!(Date.parse(cert.validFrom)<=now()&&now()<Date.parse(cert.validTo)))
      throw Error('The phone certificate is invalid or expired. Check the clock and enable manually.');
    let network;
    try{network=await probe.read();}catch{}
    if(!network)throw Error('Cannot verify a Private Windows network on a physical Wi-Fi or Ethernet adapter. Check network settings.');
    return {address:a.address,port,match:hash(JSON.stringify([a.name,a.mac,a.cidr,a.address,port,network,hash(cert.raw)]))};
  }
  async function restore(){
    if(!data.resume||listener||starting)return;
    starting=true;
    try{await enable(data.resume,true);}
    catch(error){stop();reason='Phone access stayed off. '+(error.message||'Verify the saved connection in Settings.');}
    finally{starting=false;}
  }
  async function enable({address,port,match},automatic=false){
    const epoch=generation;
    adapter=availableAdapters().find(a=>a.address===address);
    if(!adapter)throw Error('Choose an available private IPv4 adapter. Reconnect to your trusted network if it is missing.');
    if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Enter a whole HTTPS port number from 1024 through 65535.');
    if(automatic){
      if(!data.identity||!match)throw Error('Missing protected connection settings.');
      probe=openProbe();
      const saved=await trusted(adapter,port,probe);
      if(epoch!==generation||saved.match!==match||!current())throw Error('The trusted network, adapter or certificate changed. Review Settings.');
      // Fail closed if protected revocations and sequence numbers cannot be persisted.
      save();
    }
    let identity=data.identity,server;
    try{
      if(identity?.address!==address||Date.parse(new crypto.X509Certificate(identity.cert).validTo)<=now()){
        if(automatic)throw Error();
        identity=await issue(address);
      }
      const {key,cert}=identity;
      pin=hash(new crypto.X509Certificate(cert).raw);
      server=https.createServer({key,cert,minVersion:'TLSv1.2',maxHeaderSize:4096,handshakeTimeout:5000,requestTimeout:10000,headersTimeout:5000},(req,res)=>handle(req,res,server));
    }catch{
      throw Error('Could not prepare the phone HTTPS certificate. Check the PC clock and whether Windows PowerShell is available.');
    }
    if(epoch!==generation)throw Error('Phone access stopped.');
    endpoint='https://'+address+':'+port;
    server.maxConnections=12;
    server.maxRequestsPerSocket=1;
    server.setTimeout(30000,s=>s.destroy());
    server.on('connection',s=>{
      if(!fresh(server)||!allowed(s.remoteAddress,adapter))return s.destroy();
      sockets.add(s);s.once('close',()=>sockets.delete(s));
    });
    server.on('secureConnection',s=>{if(!fresh(server))return s.destroy();sockets.add(s);s.once('close',()=>sockets.delete(s));});
    listener=server;
    if(automatic)monitor(server,{address,port,match});
    try{
      await new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(port,address,()=>{server.off('error',reject);resolve();});
      });
    }catch(error){
      if(error.code==='EADDRINUSE')throw Error('That HTTPS port is already in use. Choose another port or stop the other listener.');
      if(error.code==='EACCES')throw Error('Windows denied access to this HTTPS port. Choose a different, unreserved port.');
      if(error.code==='EADDRNOTAVAIL')throw Error('The selected address is no longer available. Select the current private adapter.');
      throw Error('Could not listen on the selected network. Reconnect to the private network and try another port.');
    }
    server.on('error',()=>{if(listener===server)stop();});
    reason='';
    if(identity!==data.identity){
      // Commit the new identity only after a successful bind and protected write.
      for(const paired of data.devices)api.clear?.(paired.device);
      save({...data,identity,devices:[]});
    }
    timer=setInterval(()=>{
      for(const [k,v] of limits)if(v.until<=now())limits.delete(k);
      if(fresh(server)&&!current()){
        if(lease)loseTrust();else stop();
      }
    },3000);
  }
  async function control(action='state',args={}){
    if(starting)throw Error('Please wait for the phone listener to start.');
    if(listener)fresh(listener);
    if(!args||typeof args!=='object'||Array.isArray(args)||!['state','resume','enable','disable','invite','approve','reject','revoke','capture','toolInstall','inputs','blenderInstall'].includes(action))
      throw Error('Invalid phone settings request. Reopen Settings and try again.');
    if(challenge?.until<=now())challenge=null;
    if(pending?.until<=now())pending=null;
    if(action==='enable'&&!listener){
      starting=true;
      try{if(data.resume)save({...data,resume:null});await enable(args);}catch(error){stop();throw error;}
      finally{starting=false;}
    }
    if(action==='disable'||action==='resume'&&args.enabled===false){
      if(action==='disable')stop();
      if(data.resume)save({...data,resume:null});
      reason='';
    }else if(action==='resume'){
      if(args.enabled!==true||!listener)throw Error('Enable phone access first.');
      starting=true;
      const active=listener;
      try{
        if(lease){
          // An opt-out must not let a later opt-in rebind to a different network.
          save({...data,resume:lease.expected});
        }else{
          probe=openProbe();
          const resume=await trusted(adapter,listener.address().port,probe);
          if(active!==listener||!current())throw Error('Connection changed. Try again.');
          save({...data,resume});
          monitor(active,resume);
        }
        reason='';
      }finally{
        if(!lease){probe?.close();probe=null;}
        starting=false;
      }
    }
    if(['capture','toolInstall','inputs','blenderInstall'].includes(action)){
      const target=data.devices.find(d=>d.device===args.device);
      if(!target||typeof args.enabled!=='boolean')throw Error('Choose a paired phone and a permission.');
      const scopes=target.scopes.filter(s=>s!==action);
      if(args.enabled)scopes.push(action);
      if(action==='inputs'&&!args.enabled)api.dropInputs?.(target.device);
      save({...data,devices:data.devices.map(d=>d===target?{...d,scopes}:d)});
      for(const s of sockets)if(s.device===target.device)s.destroy();
    }
    if(action==='revoke'){
      if(!data.devices.some(d=>d.device===args.device))throw Error('Select a currently paired phone to revoke.');
      revoke(args.device);
    }
    if(action==='reject')pending=challenge=null;
    if(listener&&action==='invite'){
      pending=null;
      challenge={value:random(),until:now()+120000};
    }
    if(action==='approve'){
      if(!listener||!pending||pending.device!==args.device)throw Error('This phone request is no longer pending. Create a new invitation and compare the codes.');
      if(['media','run','paid','models','capture','toolInstall','inputs','blenderInstall'].some(k=>Object.hasOwn(args,k)&&typeof args[k]!=='boolean'))throw Error('Select valid phone permissions and try again.');
      const scopes=['read',...['media','run','paid','models','capture','toolInstall','inputs','blenderInstall'].filter(k=>args[k]===true)];
      const device={device:pending.device,name:pending.name,proof:pending.proof,scopes,seq:0};
      save({...data,devices:[...data.devices,device]});
      pending=null;
    }
    return {endpoint,resume:!!data.resume,reason,adapters:availableAdapters(),address:data.identity?.address,
      invite:challenge&&['1',endpoint,pin,challenge.value].join('|'),
      pending:pending&&{name:pending.name,device:pending.device,code:pending.proof.slice(0,8),ip:pending.ip},
      devices:data.devices.map(({name,device,lastSeen,scopes})=>({name,device,lastSeen,scopes}))};
  }
  return {control,stop,restore};
}
module.exports={create,local,privateIP,hash,random};
