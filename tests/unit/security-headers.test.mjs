import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../../apps/web/next.config.mjs';

test('web service sends baseline security headers and HSTS only in production',async()=>{
 const original=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='production';
  const production=await config.headers();
  const headers=Object.fromEntries(production[0].headers.map(({key,value})=>[key,value]));
  assert.equal(headers['X-Content-Type-Options'],'nosniff');
  assert.equal(headers['X-Frame-Options'],'DENY');
  assert.equal(headers['Referrer-Policy'],'strict-origin-when-cross-origin');
  assert.equal(headers['Permissions-Policy'],'camera=(), microphone=(), geolocation=()');
  assert.equal(headers['Strict-Transport-Security'],'max-age=31536000');

  process.env.NODE_ENV='development';
  const development=await config.headers();
  assert.equal(development[0].headers.some(({key})=>key==='Strict-Transport-Security'),false);
 }finally{
  if(original===undefined)delete process.env.NODE_ENV;
  else process.env.NODE_ENV=original;
 }
});
