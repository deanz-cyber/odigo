const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const pages = {
 '/features/': ['Odigo Messenger Features', 'Discover people by topic or language, organize contacts and send private messages.', 'Explore the radar, choose search filters and manage your discovery visibility.'],
 '/download/': ['Download Odigo Messenger', 'Explore Odigo for Windows, Android and the web.', 'Check the homepage for current download availability. You can also open Odigo Web in your browser.'],
 '/faq/': ['Odigo Messenger FAQ', 'Learn how to discover people and use Odigo Web.', 'Open Discover, choose search filters and select GO. To hide from the radar, change your discovery visibility.'],
};
export function seoHead(config, origin, pathname='/') {
 const page = pages[pathname];
 const title = page?.[0] ?? config.seoTitle;
 const description = page?.[1] ?? config.seoDescription;
 const url = origin + pathname;
 const image = origin + '/mobile/icon-512.png';
 const socialTitle = page ? title : config.seoSocialTitle;
 const socialDescription = page ? description : config.seoSocialDescription;
 const schema = {'@context':'https://schema.org','@graph':[{'@type':'WebSite','@id':origin+'/#site',url:origin+'/',name:config.siteName,inLanguage:'en'},{'@type':'WebApplication','@id':origin+'/#messenger',name:'Odigo Messenger',url:origin+'/web/',description:config.seoDescription,image,applicationCategory:'CommunicationApplication',browserRequirements:'Requires JavaScript'}]};
 const meta = (key,value,property=false) => '<meta '+(property?'property':'name')+'="'+key+'" content="'+escape(value)+'">';
 return ['<title>'+escape(title)+'</title>','<link rel="canonical" href="'+escape(url)+'">',meta('description',description),meta('robots',config.seoIndex?'index,follow,max-image-preview:large':'noindex,follow'),meta('og:type','website',true),meta('og:url',url,true),meta('og:site_name',config.siteName,true),meta('og:title',socialTitle,true),meta('og:description',socialDescription,true),meta('og:image',image,true),meta('twitter:card','summary'),meta('twitter:title',socialTitle),meta('twitter:description',socialDescription),meta('twitter:image',image),config.seoSchema?'<script type="application/ld+json">'+JSON.stringify(schema).replace(/</g,'\\u003c')+'</script>':''].join('\n');
}
export function renderLanding(html, config, origin) {
 return html.replace(/<title>[\s\S]*?<\/title>[\s\S]*?(?=<link rel="icon")/,()=>seoHead(config,origin)+'\n').replace('</footer>',()=>Object.entries(pages).map(([url,p])=>'<a href="'+url+'">'+escape(p[0])+'</a>').join(' ')+'</footer>');
}
export function renderPage(config,origin,pathname) {
 const [title,description,body]=pages[pathname];
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+seoHead(config,origin,pathname)+'<link rel="stylesheet" href="/operations/site.css"></head><body class="home"><main class="frame"><nav><a href="/">Odigo home</a></nav><h1>'+escape(title)+'</h1><p>'+escape(description)+'</p><p>'+escape(body)+'</p><p><a href="/web/">Open Odigo Web</a></p><p><a href="/">Platforms and downloads</a></p></main></body></html>';
}
export function sitemap(config,origin) {
 return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+(config.seoIndex?['/',...Object.keys(pages)].map(p=>'<url><loc>'+escape(origin+p)+'</loc></url>').join(''):'')+'</urlset>';
}
export function robots(origin) { return 'User-agent: *\nAllow: /\nSitemap: '+origin+'/sitemap.xml\n'; }
