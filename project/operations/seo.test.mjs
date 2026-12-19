import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seoHead, renderLanding, renderPage, sitemap, robots, pages } from './seo.mjs';
const origin='https://odigo.run.place';
const config={siteName:'Odigo',seoTitle:'Title <script>',seoDescription:'Description "quoted"',seoSocialTitle:'Social',seoSocialDescription:'Share',seoIndex:true,seoSchema:true};
test('SEO escapes markup and emits canonical and social metadata',()=>{
 const head=seoHead({...config,seoDescription:'</script><script>alert(1)</script>'},origin);
 assert.match(head, /Title &lt;script&gt;/);
 assert.match(head,/twitter:title/);
 assert.match(head,/rel="canonical"/);
 assert.equal((head.match(/<\/script>/g)||[]).length,1);
 const json=head.match(/application\/ld\+json">([^]*?)<\/script>/)[1];
 assert.doesNotThrow(()=>JSON.parse(json));
});
test('landing retains content and links, replaces metadata once',()=>{
 const html=renderLanding(readFileSync(new URL('./landing.html',import.meta.url),'utf8'),config,origin);
 assert.equal((html.match(/<title>/g)||[]).length,1);
 assert.match(html, /id="headline"/);
 assert.match(html, /landing\.js/);
 for(const path of Object.keys(pages)) assert.ok(html.includes('href="'+path+'"'));
});
test('sitemap and indexing switch',()=>{
 for(const path of ['/',...Object.keys(pages)]) assert.ok(sitemap(config,origin).includes(origin+path));
 assert.doesNotMatch(sitemap({...config,seoIndex:false},origin),/<loc>/);
 assert.match(seoHead({...config,seoIndex:false,seoSchema:false},origin),/noindex,follow/);
 assert.doesNotMatch(seoHead({...config,seoSchema:false},origin),/ld\+json/);
 assert.ok(robots(origin).includes(origin+'/sitemap.xml'));
});
test('public pages have distinct canonical URLs',()=>{
 for(const path of Object.keys(pages)) assert.ok(renderPage(config,origin,path).includes('href="'+origin+path+'"'));
});
test('public pages retain complete navigation and accessible page titles',()=>{
 for(const path of Object.keys(pages)) {
  const html=renderPage(config,origin,path);
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.match(html,/<footer/);
  const header=html.split('</header>')[0];
  for(const url of Object.keys(pages)) assert.ok(header.includes('href="'+url+'"'));
  assert.ok(header.includes('href="'+path+'" aria-current="page"'));
 }
});
