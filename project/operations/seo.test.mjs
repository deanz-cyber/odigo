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
test('Search Console verification is optional, validated and homepage-only',()=>{
 const verified={...config,googleSiteVerification:'Example_abc-123'};
 assert.match(seoHead(verified,origin),/name="google-site-verification" content="Example_abc-123"/);
 assert.doesNotMatch(seoHead(config,origin),/google-site-verification/);
 assert.doesNotMatch(seoHead({...verified,googleSiteVerification:'"><script>'},origin),/google-site-verification/);
 assert.doesNotMatch(seoHead(verified,origin,'/faq/'),/google-site-verification/);
});
test('FAQ schema follows visible answers and breadcrumbs use canonical URLs',()=>{
 const html=renderPage(config,origin,'/faq/');
 const graph=JSON.parse(html.match(/application\/ld\+json">([^]*?)<\/script>/)[1])['@graph'];
 const faq=graph.find(item=>item['@type']==='FAQPage');
 assert.equal(faq.mainEntity.length,(html.match(/<summary>/g)||[]).length);
 for (const q of faq.mainEntity) {
  assert.ok(html.includes('<summary>'+q.name+'</summary>'));
  assert.ok(html.includes('<p>'+q.acceptedAnswer.text+'</p>'));
 }
 assert.equal(graph.find(item=>item['@type']==='BreadcrumbList').itemListElement[1].item,origin+'/faq/');
});
test('both sitemaps list only approved public pages, never admin or app routes',()=>{
 const expected=['/','/android/','/download/','/faq/','/features/'].map(path=>origin+path);
 for (const xml of [sitemap(config,origin),readFileSync(new URL('./sitemap.xml',import.meta.url),'utf8')]) {
  assert.doesNotMatch(xml,/admin/i);
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]).sort(),expected);
 }
});

test('public pages share wide and square Odigo previews',()=>{
 for(const path of ['/', ...Object.keys(pages), '/android/']){
  const head=seoHead(config,origin,path);
  const graph=JSON.parse(head.split('application/ld+json">')[1].split('</script>')[0])['@graph'];
  const page=graph.find(item=>item.url===origin+path && item.primaryImageOfPage);
  assert.equal(page.primaryImageOfPage.url,origin+'/images/odigo-630.jpg');
  assert.equal(page.image[1].height,1200);
  assert.ok(head.includes('twitter:card" content="summary_large_image"'));
  for(const height of [630,1200]){
   assert.ok(head.includes('og:image" content="'+origin+'/images/odigo-'+height+'.jpg"'));
   const jpg=readFileSync(new URL('./odigo-'+height+'.jpg',import.meta.url));
   assert.equal(jpg.readUInt16BE(0),0xffd8);
  }
 }
});
