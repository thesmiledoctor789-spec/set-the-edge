import { Router } from "express";
import * as oidc from "openid-client";
import { db, usersTable } from "@workspace/dih-db";
import { createSession, clearSession, getSessionId, getOidcConfig, SESSION_COOKIE, SESSION_TTL } from "../lib/creator-auth";
import { GetCurrentAuthUserResponse } from "@workspace/dih-api-zod";

const router=Router();
const safeReturn=(v:unknown)=>typeof v==="string"&&/^\/(?!\/)/.test(v)&&!v.includes("\\")?v:"/creator";
const origin=(req:import("express").Request)=>`${req.get("x-forwarded-proto")||"https"}://${req.get("x-forwarded-host")||req.get("host")}`;
router.get("/auth/user",(req,res)=>res.set("Cache-Control","no-store").json(GetCurrentAuthUserResponse.parse({user:req.user??null})));
router.get("/login",async(req,res)=>{
  const config=await getOidcConfig(),state=oidc.randomState(),nonce=oidc.randomNonce(),verifier=oidc.randomPKCECodeVerifier();
  for(const [key,value] of Object.entries({state,nonce,code_verifier:verifier,return_to:safeReturn(req.query.returnTo)}))
    res.cookie(key,value,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:600000});
  res.redirect(oidc.buildAuthorizationUrl(config,{
    redirect_uri:`${origin(req)}/api/dih/callback`,scope:"openid email profile offline_access",state,nonce,
    code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:"S256",prompt:"login consent",
  }).href);
});
router.get("/callback",async(req,res)=>{
  const {state,nonce,code_verifier}=req.cookies||{};
  if(!state||!nonce||!code_verifier){res.redirect("/creator?auth=expired");return;}
  const returnTo=safeReturn(req.cookies.return_to);
  for(const key of ["state","nonce","code_verifier","return_to"])res.clearCookie(key,{path:"/"});
  try {
    const config=await getOidcConfig();
    const url=new URL(`${origin(req)}/api/dih/callback`);
    url.search=new URL(req.originalUrl,origin(req)).search;
    const tokens=await oidc.authorizationCodeGrant(config,url,{expectedState:state,expectedNonce:nonce,pkceCodeVerifier:code_verifier,idTokenExpected:true});
    const claims=tokens.claims();
    if(!claims?.sub)throw new Error("Missing identity");
    // Only verified IdP emails may claim an allowlisted creator.
    const userInfo=claims.email_verified===undefined?await oidc.fetchUserInfo(config,tokens.access_token,claims.sub):claims;
    const email=userInfo.email_verified===true&&typeof userInfo.email==="string"?userInfo.email.toLowerCase().trim():null;
    const user={id:claims.sub,email,firstName:typeof claims.first_name==="string"?claims.first_name:null,lastName:typeof claims.last_name==="string"?claims.last_name:null,profileImageUrl:typeof claims.picture==="string"?claims.picture:null};
    await db.insert(usersTable).values(user).onConflictDoUpdate({target:usersTable.id,set:{...user,updatedAt:new Date()}});
    await clearSession(res,getSessionId(req));
    const sid=await createSession({user,access_token:tokens.access_token,refresh_token:tokens.refresh_token,expires_at:claims.exp});
    res.cookie(SESSION_COOKIE,sid,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:SESSION_TTL});
    res.redirect(returnTo);
  } catch(error) {
    req.log.warn({name:error instanceof Error?error.name:"AuthError"},"Creator login failed");
    res.redirect("/creator?auth=failed");
  }
});
router.get("/logout",async(req,res)=>{
  await clearSession(res,getSessionId(req));
  res.redirect(oidc.buildEndSessionUrl(await getOidcConfig(),{client_id:process.env.REPL_ID!,post_logout_redirect_uri:new URL(safeReturn(req.query.returnTo),origin(req)).href}).href);
});
export default router;
