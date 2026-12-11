import { createRemoteJWKSet, jwtVerify } from 'jose';
import { UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { randomBytes, createHash } from 'node:crypto';
const issuer = process.env.SUPABASE_URL ? new URL('/auth/v1',process.env.SUPABASE_URL).href : undefined;
const keys = issuer ? createRemoteJWKSet(new URL(issuer+'/.well-known/jwks.json')) : undefined;
export async function identity(header?:string) {
  if (!keys || !issuer || !header?.startsWith('Bearer ')) throw new UnauthorizedException('Sign in required');
  try {
    const {payload}=await jwtVerify(header.slice(7),keys,{issuer,audience:'authenticated',algorithms:['ES256','RS256'],requiredClaims:['exp','sub']});
    return {id:z.uuid().parse(payload.sub),mfa:payload.aal==='aal2'};
  } catch {throw new UnauthorizedException('Session expired or invalid');}
}
// Local, random browser session. Available only against the loopback development database.
export function guestIdentity(cookie:string|undefined) {
  const existing=cookie?.split(';').map(c=>c.trim()).find(c=>/^nb_guest=[a-f0-9]{64}$/.test(c))?.slice(9);
  const token=existing??randomBytes(32).toString('hex');
  const hex=createHash('sha256').update('nightbite-local:'+token).digest('hex');
  return {token,id:[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-')};
}
