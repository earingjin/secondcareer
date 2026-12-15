// D6-06: authenticated encryption of a counselor's current temporary password (AES-256-GCM, Web Crypto only, no new dependency).
// The key lives only in server Secrets: SECONDCAREER_TEMP_PASSWORD_KEY_<VERSION> (base64, exactly 32 random bytes, e.g. ..._KEY_V1) and
// SECONDCAREER_TEMP_PASSWORD_ACTIVE_KEY_VERSION (e.g. v1). A new key version is added next to the old ones; old ciphertext keeps its recorded version.
// Every ciphertext is bound (as additional authenticated data) to organization, counselor, issue id and key version, so it cannot be moved to
// another account, organization or issue. A fresh random 96-bit nonce is generated per issue. Nothing here logs or returns a key or a password.
import {APIError} from './registration-http.ts';

const VERSION=/^v[0-9]{1,3}$/;
const encoder=new TextEncoder();

export type SealContext={org:string,counselor:string,issue:string};
export type Sealed={cipher:string,nonce:string,keyVersion:string};

function fromBase64(v:string):Uint8Array|null{
  if(!/^[A-Za-z0-9+/_-]+={0,2}$/.test(v))return null;
  try{
    const s=v.replace(/-/g,'+').replace(/_/g,'/');
    const bin=atob(s.padEnd(Math.ceil(s.length/4)*4,'='));
    return Uint8Array.from(bin,c=>c.charCodeAt(0));
  }catch{return null}
}
const toBase64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes));

export function activeKeyVersion():string|null{
  const v=Deno.env.get('SECONDCAREER_TEMP_PASSWORD_ACTIVE_KEY_VERSION');
  return typeof v==='string'&&VERSION.test(v)?v:null;
}
async function importKey(version:string,usage:'encrypt'|'decrypt'):Promise<CryptoKey|null>{
  if(!VERSION.test(version))return null;
  const raw=Deno.env.get('SECONDCAREER_TEMP_PASSWORD_KEY_'+version.toUpperCase());
  const bytes=typeof raw==='string'?fromBase64(raw.trim()):null;
  if(!bytes||bytes.length!==32)return null;
  return await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,[usage]);
}
// True only if the active key exists and is usable. Checked before any account is created or changed.
export async function vaultConfigured():Promise<boolean>{
  const version=activeKeyVersion();
  return !!version&&!!await importKey(version,'encrypt');
}
// Setup diagnosis (administrator only, never any value): each step is {ok} or {ok:false,code}. Codes are fixed words, so neither a key, a part of it,
// a hash nor a length can leave through them. A step that depends on a failed earlier step is reported as SKIPPED.
export type DiagStep={ok:boolean,code?:string};
export async function keyDiagnostics():Promise<{activeVersion:DiagStep,keyPresent:DiagStep,keyBase64:DiagStep,key32Bytes:DiagStep,cryptoImport:DiagStep}>{
  const skip:DiagStep={ok:false,code:'SKIPPED'},fail=(code:string):DiagStep=>({ok:false,code}),pass:DiagStep={ok:true};
  const out={activeVersion:skip,keyPresent:skip,keyBase64:skip,key32Bytes:skip,cryptoImport:skip};
  const raw=Deno.env.get('SECONDCAREER_TEMP_PASSWORD_ACTIVE_KEY_VERSION');
  if(typeof raw!=='string'||!raw)out.activeVersion=fail('ACTIVE_VERSION_MISSING');
  else if(!VERSION.test(raw))out.activeVersion=fail('ACTIVE_VERSION_INVALID');
  else out.activeVersion=pass;
  if(!out.activeVersion.ok)return out;
  const key=Deno.env.get('SECONDCAREER_TEMP_PASSWORD_KEY_'+raw!.toUpperCase());
  if(typeof key!=='string'||!key.trim()){out.keyPresent=fail('KEY_MISSING');return out}
  out.keyPresent=pass;
  const bytes=fromBase64(key.trim());
  if(!bytes){out.keyBase64=fail('KEY_NOT_BASE64');return out}
  out.keyBase64=pass;
  if(bytes.length!==32){out.key32Bytes=fail('KEY_LENGTH_INVALID');return out}
  out.key32Bytes=pass;
  try{await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt']);out.cryptoImport=pass}catch{out.cryptoImport=fail('CRYPTO_IMPORT_FAILED')}
  return out;
}
const aad=(c:SealContext,version:string)=>encoder.encode(['sp-counselor-temp-password',1,c.org,c.counselor,c.issue,version].join('|'));

export async function seal(password:string,c:SealContext):Promise<Sealed>{
  const keyVersion=activeKeyVersion(),key=keyVersion?await importKey(keyVersion,'encrypt'):null;
  if(!keyVersion||!key)throw new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
  const nonce=crypto.getRandomValues(new Uint8Array(12));
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:aad(c,keyVersion),tagLength:128},key,encoder.encode(password)));
  return {cipher:toBase64(cipher),nonce:toBase64(nonce),keyVersion};
}
// Returns null for every failure (wrong or missing key, tampered data, wrong binding). The caller never learns why.
export async function open(s:Sealed,c:SealContext):Promise<string|null>{
  try{
    const key=await importKey(s.keyVersion,'decrypt'),cipher=fromBase64(s.cipher),nonce=fromBase64(s.nonce);
    if(!key||!cipher||!nonce||nonce.length!==12||cipher.length<17||cipher.length>300)return null;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:aad(c,s.keyVersion),tagLength:128},key,cipher);
    return new TextDecoder().decode(plain);
  }catch{return null}
}
