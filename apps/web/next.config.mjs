export default {
 poweredByHeader:false,
 transpilePackages:['@nightbite/client','@nightbite/tokens'],
 devIndicators:false,
 async headers(){
  const securityHeaders=[
   {key:'X-Content-Type-Options',value:'nosniff'},
   {key:'X-Frame-Options',value:'DENY'},
   {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
   {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'},
   {key:'X-Permitted-Cross-Domain-Policies',value:'none'},
   ...(process.env.NODE_ENV==='production'?[{key:'Strict-Transport-Security',value:'max-age=31536000'}]:[]),
  ];
  return [{source:'/:path*',headers:securityHeaders}];
 },
};
