// Markup and sizing contracts only. No browser or running user session.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const tools=require('../electron/config/tools-manifest.json');
const bundle=require('esbuild').buildSync({
  stdin:{contents:`
    export {default as Library} from './src/components/LibraryCard';
    export {default as Store} from './src/components/StoreCard';
    export {default as Provider} from './src/components/ProviderCard';
    export {getPaginatedItems} from './src/components/PaginationControls';
  `,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,packages:'external'
});
const mod={exports:{}};
new Function('module','require',bundle.outputFiles[0].text)(mod,require);
const {Library,Store,Provider,getPaginatedItems}=mod.exports;
const css=fs.readFileSync('src/index.css','utf8');
const rule=name=>css.match(new RegExp('\\.'+name+' +\\{([^}]+)\\}'))[1];
assert.match(rule('catalog-header'),/flex-wrap:wrap/);
assert.match(rule('catalog-actions'),/flex-wrap:wrap.*max-width:100%/);
assert.match(css,/catalog-metadata,.catalog-details .*auto-fit,minmax\(min\(100%,7rem\),1fr/);
const basis=Number(rule('catalog-summary').match(/flex:1 1 ([\d.]+)rem/)[1])*16;
assert(basis>=60+3*112+16);
let cards=0;
function check(type,props){
  const html=renderToStaticMarkup(React.createElement(type,props));
  assert.match(html,/catalog-header.*catalog-summary.*catalog-actions/s);
  if(type!==Store)assert.equal((html.match(/card-meta-box/g)||[]).length,3);
  cards++;
  return html;
}
const pages=[];
for(let page=1;page<=Math.ceil(tools.length/6);page++){
  for(const manifest of getPaginatedItems(tools,page,6)){
    pages.push(manifest.id);
    for(const status of ['stopped','running','starting','error']){
      const html=check(Library,{tool:{...manifest,status},busyMap:{},updateInfo:{updateAvailable:true},settingsOpen:status==='error'});
      if(['comfyui','opencode'].includes(manifest.id))assert.match(html,/>Update</);
    }
    check(Store,{manifest,compatibility:{tone:'supported',label:'Supported'},extraActions:React.createElement('button',null,'Link existing install')});
  }
}
assert.deepEqual(pages,tools.map(t=>t.id));
for(const libraryStatus of ['attention','connected'])check(Provider,{provider:{name:'Cloud',libraryStatus,selectedModel:'long-model-name'.repeat(8)}});
// Model the flex line break at the card width, independent of viewport breakpoints.
for(const w of [280,360,400,490,540,640,714,800,960,1100]){
  for(const buttons of [120,245,388,416,600]){
    const available=w-26;
    const beside=available>=basis+8+buttons;
    const inner=available-60-(beside?buttons+8:0);
    const cols=Math.min(3,Math.max(1,Math.floor((inner+8)/120)));
    assert((inner-8*(cols-1))/cols>=112);
    if(w===714 && buttons>=388)assert(!beside);
    if(w===714 && buttons<=245)assert(beside);
  }
}
console.log(cards,'server-rendered catalog variants passed and 50 layout calculations passed');
