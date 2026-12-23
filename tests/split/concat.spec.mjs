// 모듈 그래프 검사: src 진입점의 정적 import 그래프가 끊김·고아·순환 없이 src/js·src/data·src/browser·src/shared·src/roles(·src/live) 전체를 포함하는지 본다.
// 서버 기준 이전 뒤 legacy 대조(분할 파일 === legacy, 전역 82개)는 제거했다. 이 파일은 legacy 를 읽지 않는다.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');

const moduleImports = text => [
  ...[...text.matchAll(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"];?/gm)].map(m=>m[1]),
  ...[...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m=>m[1]),
  // Web Worker 진입점(new Worker(new URL('./x.js',import.meta.url)))도 모듈 그래프에 포함한다(엑셀 읽기 worker).
  ...[...text.matchAll(/new\s+Worker\(\s*new\s+URL\(\s*['"]([^'"]+)['"]/g)].map(m=>m[1])
];
const resolveImport = (from,spec) => path.resolve(path.dirname(from),spec);
// 6-a PPT 내보내기가 package.json 에 선언된 npm 패키지(pptxgenjs)를 동적으로 가져온다. 선언된 의존성(하위 경로 포함, 예: read-excel-file/universal-single-thread)만 상대 경로 검사에서 제외한다.
const declaredPackages = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies || {}));

test('단일 ES 모듈 진입점의 정적 import 그래프가 끊김·고아·순환 없이 src/js·src/data 전체를 포함한다', () => {
  expect(src.match(/<script\s+type="module">/g)||[]).toHaveLength(1);
  expect(src).not.toMatch(/<script\s+src="(?:js|data)\//);
  const inline=/<script\s+type="module">([\s\S]*?)<\/script>/.exec(src);
  expect(inline).not.toBeNull();
  const entry=path.join(root,'src','index.html'),seen=new Set(),visiting=new Set();
  const walk=(file,text)=>{
    if(visiting.has(file))throw new Error('module 순환: '+file);
    if(seen.has(file))return;
    visiting.add(file);
    for(const spec of moduleImports(text)){
      if(!spec.startsWith('.')&&declaredPackages.has(spec.split('/').slice(0,spec.startsWith('@')?2:1).join('/')))continue;
      expect(spec,file).toMatch(/^\.\.?\//);
      const dep=resolveImport(file,spec);
      expect(fs.existsSync(dep),`${file} -> ${spec}`).toBe(true);
      walk(dep,fs.readFileSync(dep,'utf8'));
    }
    visiting.delete(file);seen.add(file);
  };
  walk(entry,inline[1]);
  const liveEntry=seen.has(path.join(root,'src','main.js'));
  // Registration is now connected; account creation stays disabled server-side
  // until the required assessment guard and schema integration are enabled.
  // STEP 4: the counselor comparison screen was removed (REQ-C-010). compare-view.js is kept, unconnected, as the base of the
  // administrator comparison screen whose display/print format is still undecided. Connect it there and empty this list.
  const allowedDisconnected = [];
  for (const file of allowedDisconnected) {
    expect(fs.existsSync(file), file).toBe(true);
    expect(seen.has(file), `${file} must remain disconnected`).toBe(false);
  }
  const expected=[...['js','data','browser','shared','roles',...(liveEntry?['live']:[])].flatMap(d=>fs.readdirSync(path.join(root,'src',d),{recursive:true}).filter(f=>f.endsWith('.js')).map(f=>path.join(root,'src',d,f))),path.join(root,'src','prototype.js'),...(liveEntry?[path.join(root,'src','main.js')]:[])].filter(f=>!allowedDisconnected.includes(f)).sort();
  expect([...seen].filter(f=>f!==entry).sort()).toEqual(expected);
});
