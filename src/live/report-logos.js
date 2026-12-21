// 보고서(서버가 만든 HTML)의 로고 자리 <img data-report-logo="jm|hdc">에 실제 로고 이미지를 연결한다.
// 서버 함수는 빌드 산출물의 해시 경로를 알 수 없으므로 프런트에서 연결한다.
// new URL(…, import.meta.url)은 Vite가 빌드 때 해시 경로로 바꾸는 정적 자산 방식이며, 소스를 그대로 서빙하는 테스트에서도 동작한다.
const SOURCES={
  jm:new URL('../assets/jmcareer-logo.webp',import.meta.url).href,
  hdc:new URL('../assets/human-data-center-logo.webp',import.meta.url).href
};
export function applyReportLogos(root){
  if(!root)return;
  root.querySelectorAll('img[data-report-logo]').forEach(img=>{
    const src=SOURCES[img.dataset.reportLogo];
    if(src&&img.getAttribute('src')!==src)img.setAttribute('src',src);
  });
}
