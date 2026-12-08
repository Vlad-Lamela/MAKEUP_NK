const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const input=path.join(root,'beauty-scout-site'), output=path.join(root,'docs');
if(!fs.existsSync(path.join(input,'index.html'))) throw Error('Beauty Scout Pages entrypoint missing');
fs.mkdirSync(output,{recursive:true});
// Keep the original build artifacts and public asset paths; publish only the selected landing over the entry point.
fs.cpSync(input,output,{recursive:true});
fs.copyFileSync(path.join(root,'CNAME'),path.join(output,'CNAME'));
