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
function create({storage,interfaces=adapters,allowed=local,now=Date.now,api}={}){
  let data;
  try{
    storage ??= vault();
    data=storage.read();
    if(!Array.isArray(data.devices))throw Error();
  }catch{
    throw Error('Windows could not unlock phone credentials. Restart Hub under the Windows account that paired this PC.');
  }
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
  function stop(){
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
      const bytes=Buffer.from(JSON.stringify(result));
      if(bytes.length>1600000)throw Error();
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store',Connection:'close'});
      res.end(bytes);
    }
    try{
      if(listener!==server||!allowed(s.remoteAddress,adapter)||req.headers.host!==endpoint.slice(8)||
        req.method!=='POST'||req.headers.origin||req.headers['content-type']!=='application/json'||
        !/^\/v1\/[a-zA-Z]+$/.test(req.url)||!(Number(req.headers['content-length'])<=(req.url==='/v1/chunk'?700000:4096)))throw Error();
      const route=req.url.slice(4);
      status=429;
      limit(s.remoteAddress,6300);
      if(route!=='download'&&route!=='chunk')limit('actions:'+s.remoteAddress,240);
      if(route==='chunk'){
        const owner=data.devices.find(d=>d.device===req.headers['x-device']);
        const bearer=req.headers.authorization?.slice(7);
        status=403;
        if(!owner?.scopes.includes('capture')||!token(bearer)||hash(bearer)!==owner.proof)throw Error();
      }
      if(route==='pair')limit('pair',10);
      status=400;
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      if(s.destroyed||listener!==server||!current())throw Error();
      const args=JSON.parse(Buffer.concat(chunks).toString());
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
      if(route==='download'){
        status=429;
        limit('chunks:'+d.device,6000);
        status=403;
      }
      const guard=()=>{if(s.destroyed||listener!==server||!data.devices.includes(d))throw Error();};
      if(route==='clock'&&!d.clockKey){d.clockKey=random();save();}
      if(args.seq!==undefined){
        if(args.seq<=d.seq)return send(409,{error:'Request already processed. Refresh status.'});
        d.seq=args.seq;
      }
      if(args.seq||!d.lastSeen||now()-d.lastSeen>=60000){d.lastSeen=now();save();}
      if(route==='unpair'){
        s.device=null;
        revoke(d.device);
        return send(200,{removed:true});
      }
      status=route==='preview'?415:422;
      if(route==='finish')s.setTimeout(180000);
      const value=await api.call(route,args,d,guard);
      guard();
      send(200,route==='status'?{...value,scopes:d.scopes,seq:d.seq}:value);
    }catch{
      if(!res.headersSent&&!s.destroyed)send(status,{error:({415:'Frame unavailable. Refresh the media list or save the original file.',403:'Access denied. Check pairing and permissions.',429:'Too many requests. Wait a minute.',422:'Unavailable. Refresh or check the desktop.'})[status]||'Invalid companion request.'});
    }
  }
  async function enable({address,port}){
    adapter=availableAdapters().find(a=>a.address===address);
    if(!adapter)throw Error('Choose an available private IPv4 adapter. Reconnect to your trusted network if it is missing.');
    if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Enter a whole HTTPS port number from 1024 through 65535.');
    let identity=data.identity,server;
    try{
      if(identity?.address!==address||Date.parse(new crypto.X509Certificate(identity.cert).validTo)<=now()){
        identity=await issue(address);
      }
      const {key,cert}=identity;
      pin=hash(new crypto.X509Certificate(cert).raw);
      server=https.createServer({key,cert,minVersion:'TLSv1.2',maxHeaderSize:4096,handshakeTimeout:5000,requestTimeout:10000,headersTimeout:5000},(req,res)=>handle(req,res,server));
    }catch{
      throw Error('Could not prepare the phone HTTPS certificate. Check the PC clock and whether Windows PowerShell is available.');
    }
    endpoint='https://'+address+':'+port;
    server.maxConnections=12;
    server.maxRequestsPerSocket=1;
    server.setTimeout(30000,s=>s.destroy());
    server.on('connection',s=>{
      if(!allowed(s.remoteAddress,adapter))return s.destroy();
      sockets.add(s);s.once('close',()=>sockets.delete(s));
    });
    server.on('secureConnection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});
    listener=server;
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
    server.on('error',stop);
    if(identity!==data.identity){
      // Commit the new identity only after a successful bind and protected write.
      save({...data,identity,devices:[]});
    }
    timer=setInterval(()=>{
      for(const [k,v] of limits)if(v.until<=now())limits.delete(k);
      if(!current())stop();
    },3000);
  }
  async function control(action='state',args={}){
    if(starting)throw Error('Please wait for the phone listener to start.');
    if(!args||typeof args!=='object'||Array.isArray(args)||!['state','enable','disable','invite','approve','reject','revoke','capture'].includes(action))
      throw Error('Invalid phone settings request. Reopen Settings and try again.');
    if(challenge?.until<=now())challenge=null;
    if(pending?.until<=now())pending=null;
    if(action==='enable'&&!listener){
      starting=true;
      try{await enable(args);}catch(error){stop();throw error;}
      finally{starting=false;}
    }
    if(action==='disable')stop();
    if(action==='capture'){
      const target=data.devices.find(d=>d.device===args.device);
      if(!target||typeof args.enabled!=='boolean')throw Error('Choose a paired phone and a recording permission.');
      const scopes=target.scopes.filter(s=>s!=='capture');
      if(args.enabled)scopes.push('capture');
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
      if(['media','run','paid','models','capture'].some(k=>Object.hasOwn(args,k)&&typeof args[k]!=='boolean'))throw Error('Select valid phone permissions and try again.');
      const scopes=['read',...['media','run','paid','models','capture'].filter(k=>args[k]===true)];
      const device={device:pending.device,name:pending.name,proof:pending.proof,scopes,seq:0};
      save({...data,devices:[...data.devices,device]});
      pending=null;
    }
    return {endpoint,adapters:availableAdapters(),address:data.identity?.address,
      invite:challenge&&['1',endpoint,pin,challenge.value].join('|'),
      pending:pending&&{name:pending.name,device:pending.device,code:pending.proof.slice(0,8),ip:pending.ip},
      devices:data.devices.map(({name,device,lastSeen,scopes})=>({name,device,lastSeen,scopes}))};
  }
  return {control,stop};
}
module.exports={create,local,privateIP,hash,random};
