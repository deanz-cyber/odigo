const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const pages = {
 '/features/': ['Odigo Messenger Features', 'Discover people by topic or language, organize contacts and send private messages.', 'Explore the radar, choose search filters and manage your discovery visibility.'],
 '/download/': ['Download Odigo Messenger', 'Choose how to use Odigo Messenger. Open the web app, get the Android APK or check Windows installer availability.', 'Check the homepage for current download availability. You can also open Odigo Web in your browser.'],
 '/faq/': ['Odigo Messenger FAQ', 'Find answers about signing in, finding people on the radar, hiding your profile, organizing contacts and installing Odigo on Android or Windows.', 'Open Discover, choose search filters and select GO. To hide from the radar, change your discovery visibility.'],
};
const androidPage = ['Download Odigo Messenger for Android', 'Get the Odigo Android APK or scan the QR code to open the download on your phone. Sign in to access your chats and contacts.'];
const publicPaths = ['/', ...Object.keys(pages), '/android/'];

export function seoHead(config, origin, pathname='/') {
 const page = pathname === '/android/' ? androidPage : pages[pathname];
 const title = page?.[0] ?? config.seoTitle;
 const description = page?.[1] ?? config.seoDescription;
 const url = origin + pathname;
 const image = origin + '/images/odigo-630.jpg';
 const square = origin + '/images/odigo-1200.jpg';
 const alt = 'Odigo Messenger radar and contacts on desktop and Android';
 const preview = (src,height) => ({'@type':'ImageObject',url:src,contentUrl:src,width:1200,height,caption:alt});
 const imageTags = (src,height) => [
    meta('og:image',src,true),meta('og:image:type','image/jpeg',true),
    meta('og:image:width',1200,true),meta('og:image:height',height,true),meta('og:image:alt',alt,true)
 ].join('\n');
 const socialTitle = page ? title : config.seoSocialTitle;
 const socialDescription = page ? description : config.seoSocialDescription;
 const schema = {'@context':'https://schema.org','@graph':[{'@type':'WebSite','@id':origin+'/#site',url:origin+'/',name:config.siteName,inLanguage:'en'},{'@type':'WebApplication','@id':origin+'/#messenger',name:'Odigo Messenger',url:origin+'/web/',description:config.seoDescription,image:[image,square],applicationCategory:'CommunicationApplication',browserRequirements:'Requires JavaScript'}]};
 const current = {'@type':pathname === '/faq/' ? 'FAQPage' : 'WebPage','@id':url+'#page',url,name:title,
    description,primaryImageOfPage:preview(image,630),image:[image,preview(square,1200)],inLanguage:'en',isPartOf:{'@id':origin+'/#site'},about:{'@id':origin+'/#messenger'}};
 if (page) {
    const crumbs = {'@type':'BreadcrumbList','@id':url+'#breadcrumbs',itemListElement:[
        {'@type':'ListItem',position:1,name:config.siteName,item:origin+'/'},
        {'@type':'ListItem',position:2,name:title,item:url}
    ]};
    current.breadcrumb={'@id':crumbs['@id']};
    schema['@graph'].push(crumbs);
 }
 if (pathname === '/faq/') current.mainEntity = questions.flatMap(([,items])=>items.map(([name,text])=>({
    '@type':'Question', name, acceptedAnswer:{'@type':'Answer',text}
 })));
 schema['@graph'].push(current);
 const meta = (key,value,property=false) => '<meta '+(property?'property':'name')+'="'+key+'" content="'+escape(value)+'">';
 return ['<title>'+escape(title)+'</title>','<link rel="canonical" href="'+escape(url)+'">',meta('description',description),meta('robots',config.seoIndex?'index,follow,max-image-preview:large':'noindex,follow'),meta('og:type','website',true),meta('og:url',url,true),meta('og:site_name',config.siteName,true),meta('og:title',socialTitle,true),meta('og:description',socialDescription,true),imageTags(image,630),imageTags(square,1200),meta('og:locale','en_US',true),
    pathname==='/' && /^[A-Za-z0-9_-]{1,128}$/.test(config.googleSiteVerification ?? '') ? meta('google-site-verification',config.googleSiteVerification) : '',
    meta('twitter:card','summary_large_image'),meta('twitter:title',socialTitle),meta('twitter:description',socialDescription),meta('twitter:image',image),meta('twitter:image:alt',alt),config.seoSchema?'<script type="application/ld+json">'+JSON.stringify(schema).replace(/</g,'\\u003c')+'</script>':''].join('\n');
}
export function renderLanding(html, config, origin, pathname='/') {
 return html.replace(/<title>[\s\S]*?<\/title>[\s\S]*?(?=<link rel="icon")/,()=>seoHead(config,origin,pathname)+'\n');
}
const navigation = [['/features/','Features'],['/download/','Download'],['/faq/','FAQ']];
function siteHeader(path) {
 return `<header><div class="frame">
<a href="/" class="logo"><img src="/mobile/wordmark.png" alt="Odigo"></a>
<nav aria-label="Main">${navigation.map(([url,label])=>`<a href="${url}"${url===path?' aria-current="page"':''}>${label}</a>`).join('')}</nav>
<a href="/web/" class="signin">Sign in <span>→</span></a></div></header>`;
}
const siteFooter = `<footer class="frame"><a href="/"><img src="/mobile/wordmark.png" alt="Odigo home"></a>
<a href="/features/">Features</a><a href="/download/">Download</a><a href="/faq/">FAQ</a>
<a href="/#tour">Explore Odigo</a><a href="/#platforms">Platforms</a><a href="/web/">Odigo Web</a><a href="/classic/">Open Odigo Classic</a></footer>`;

const questions = [
 ['Getting started', [
  ['How do I use Odigo without installing anything?', 'Open <a href="/web/">Odigo Web</a> in your browser. Sign in with your email and password or create an account on the sign-in screen.'],
  ['Can I use the same account on different devices?', 'Yes. Sign in with the same account on the web, Android or Windows to access your saved contacts and conversations. <a href="/download/">Choose your platform</a>.'],
  ['Where can I find the classic interface?', 'Open <a href="/classic/">Odigo Classic</a> for the Serbian interface. You can use your existing account.']
 ]],
 ['Radar and visibility', [
  ['How do I find people who share my interests?', 'Open Discover or Radar, choose Search Filters and select a topic or language. Press GO, then select a profile to start a conversation.'],
  ['Why is my radar empty?', 'Try All Topics and clear the other search filters. Press GO again. People who are offline or have hidden their profiles may not appear.'],
  ['How do I hide my profile from the radar?', 'Open Discovery visibility and select Hidden. On desktop, use the visibility control next to the Odigo logo. Select Visible to appear again.'],
 ]],
 ['Messages and contacts', [
  ['How do I send a private message?', 'Select someone on the radar or in your contacts. Type your message in the conversation and press Send. You can also paste a link into the message.'],
  ['How do I organize friends into groups?', 'Open Contacts or Friends and create a group. Give it a name, then add saved contacts. Removing a group leaves its contacts in your list.'],
  ['How do I find an archived conversation?', 'Open Messages and select Archive. Choose a conversation to read earlier messages.']
 ]],
 ['Apps and downloads', [
  ['Where do I get the Android APK?', 'Go to <a href="/android/">Odigo for Android</a> on your phone or scan the QR code on that page. Keep Play Protect enabled. If installation is blocked, use Odigo Web.'],
  ['Is Odigo available for Windows?', 'Check the <a href="/download/#windows">Windows download</a> for the current installer. If it is unavailable, you can sign in through your browser.'],
  ['How do I check for Android updates?', 'In the Android app, open Preferences and look for About &amp; Updates. Select Check for updates to see whether a newer version is available.']
 ]]
];

function faqPage() {
 return `<div class="guide-intro"><span class="kicker">Odigo help</span><h1>How can we <em>help?</em></h1>
 <label class="question-search" hidden><input id="question-search" type="search" aria-label="Search questions" placeholder="Search questions and answers"></label>
 <div id="question-count" role="status"></div></div>
 <div class="answers">${questions.map(([title,items])=>`<section><h2>${title}</h2><div>${items.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div></section>`).join('')}</div>`;
}

const features = `<section class="feature-hero frame"><div>
<span class="kicker">Odigo Messenger features</span>
<h1>Find your people.<br><em>Start talking.</em></h1>
<p>Choose a topic, see who’s online and start a private conversation right from the radar.</p>
<div class="enter"><a class="launch" href="/web/">Open Odigo Web <span>→</span></a><a href="#discovery">Explore features ↓</a></div></div>
<div class="demo-radar" aria-hidden="true"><i></i><b>Ø</b></div></section>
<div class="feature-light" id="discovery"><section class="frame feature-row">
<div class="illustration filters" aria-hidden="true"><b>Search filters</b><span>Topic <strong>Music</strong></span><span>Language <strong>English</strong></span><span>Availability <strong>Online</strong></span><b>GO</b></div>
<div><span class="kicker">Discover</span><h2>Start with something in common.</h2>
<p>Looking for someone to talk music with? Choose Music in Search Filters, pick a language and press GO. Select a profile to say hello.</p><a href="/web/">Try the radar →</a></div></section></div>
<section class="frame feature-row"><div><span class="kicker">Private messages</span><h2>Keep the conversation going.</h2><p>Send a message, share a link or return to an earlier chat. Sign in on another device to pick up where you left off.</p><a href="/download/">Explore the apps →</a></div>
<div class="illustration bubbles" aria-hidden="true"><span>What are you listening to? 🎧</span><span>Some old blues records.</span><span>Send me your favorite track!</span></div></section>
<div class="feature-light"><section class="frame feature-row">
<div class="illustration friends" aria-hidden="true"><b>Music friends</b></div>
<div><span class="kicker">Contacts &amp; visibility</span><h2>Stay in touch on your terms.</h2><p>Save friends in groups and see who’s available. When you want a break from discovery, choose Hidden to take your profile off the radar.</p><a href="/faq/">Read the FAQ →</a></div></section></div>`;

const download = `<div class="guide-intro"><span class="kicker">Odigo Messenger</span><h1>Choose your <em>device.</em></h1><p>One account for your contacts and conversations.</p></div>
<div class="platform-grid frame">
<section><span class="kicker">Browser</span><h2>Odigo Web</h2><p>Open the radar and chat directly in your browser. No installation required.</p><a href="/web/">Open Odigo Web →</a></section>
<section><span class="kicker">Mobile</span><h2>Android</h2><p>Get the APK on your phone or scan the download QR code from another screen.</p><a href="/android/">Get the Android app →</a></section>
<section id="windows"><span class="kicker">Desktop</span><h2>Windows</h2><p>Use Odigo Web in its own window without downloading an EXE.</p><a href="/web/#install">Install Odigo Web →</a><br>
<a id="windows-download" href="/downloads/Odigo-Windows.zip" hidden>Download for Windows ↓</a><span id="windows-label">Windows x64</span><small id="windows-unavailable"> <a href="/web/">Use Odigo Web →</a></small></section></div>`;

export function renderPage(config,origin,pathname) {
 const content = pathname==='/features/' ? features : pathname==='/faq/' ? faqPage() : download;
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 ${seoHead(config,origin,pathname)}
 <link rel="icon" href="/mobile/icon-192.png"><link rel="stylesheet" href="/operations/site.css?v=public2">
 <script type="module" src="/operations/landing.js?v=public2"></script></head>
 <body class="home guide">${siteHeader(pathname)}<main>${content}
 <section class="guide-end frame"><h2>Ready to say hello?</h2><a class="launch" href="/web/">Open Odigo Web <span>→</span></a></section>
 </main>${siteFooter}</body></html>`;
}
export function sitemap(config,origin) {
 return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+(config.seoIndex?publicPaths.map(p=>'<url><loc>'+escape(origin+p)+'</loc></url>').join(''):'')+'</urlset>';
}
export function robots(origin) { return 'User-agent: *\nAllow: /\nSitemap: '+origin+'/sitemap.xml\n'; }
