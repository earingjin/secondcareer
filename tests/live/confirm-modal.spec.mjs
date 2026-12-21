import {test,expect} from '@playwright/test';
import {serve} from '../tools/serve-static.mjs';
let server;
test.beforeAll(async()=>{server=await serve('src')});
test.afterAll(async()=>{await server.close()});
// Unit-level checks of the shared confirm modal: confirm/cancel/Escape/backdrop, focus return, text-only rendering, one at a time.
async function load(page){
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import {confirmModal,closeConfirmModal} from './live/confirm-modal.js';window.confirmModal=confirmModal;window.closeConfirmModal=closeConfirmModal;"}));
  await page.goto(server.url);
  await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<button id="trigger">열기</button>')});
  await page.waitForFunction(()=>typeof window.confirmModal==='function');
}
const ask=(page,options={})=>page.evaluate(o=>{window.__answer=undefined;const trigger=document.getElementById('trigger');trigger.focus();window.confirmModal(o).then(v=>{window.__answer=v})},{title:'제목',message:'첫 줄\n둘째 줄 <b>태그</b>',...options});
const modal=page=>page.locator('dialog[data-confirm-modal]');
const answer=page=>page.evaluate(()=>window.__answer);

test('confirm returns true, cancel/Escape/backdrop return false, focus goes back to the trigger',async({page})=>{
  await load(page);
  await ask(page);await expect(modal(page)).toBeVisible();
  await expect(modal(page).getByRole('heading',{name:'제목'})).toBeVisible();
  await modal(page).getByRole('button',{name:'확인'}).click();await expect(modal(page)).toHaveCount(0);
  await expect.poll(()=>answer(page)).toBe(true);await expect(page.locator('#trigger')).toBeFocused();
  await ask(page);await modal(page).getByRole('button',{name:'취소'}).click();await expect.poll(()=>answer(page)).toBe(false);await expect(page.locator('#trigger')).toBeFocused();
  await ask(page);await page.keyboard.press('Escape');await expect(modal(page)).toHaveCount(0);await expect.poll(()=>answer(page)).toBe(false);await expect(page.locator('#trigger')).toBeFocused();
  await ask(page);await page.mouse.click(2,2);await expect(modal(page)).toHaveCount(0);await expect.poll(()=>answer(page)).toBe(false);
});
test('text is rendered as text with line breaks, risky tones start on cancel and a second modal never opens or confirms',async({page})=>{
  await load(page);
  await ask(page,{tone:'danger'});
  const body=modal(page).locator('.confirm-modal-body');
  await expect(body).toHaveText('첫 줄\n둘째 줄 <b>태그</b>');await expect(modal(page).locator('b')).toHaveCount(0);
  await expect(body).toHaveCSS('white-space','pre-line');
  await expect(modal(page).getByRole('button',{name:'취소'})).toBeFocused();
  expect(await page.evaluate(()=>window.confirmModal({message:'두 번째'}))).toBe(false);
  await expect(modal(page)).toHaveCount(1);
  await page.evaluate(()=>window.closeConfirmModal());await expect(modal(page)).toHaveCount(0);await expect.poll(()=>answer(page)).toBe(false);
});
