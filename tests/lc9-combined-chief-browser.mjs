// Local HTTPS bridge over the normal, non-owner store. Test only.
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {createNativeWorkBrowser} from './lc9-native-work-browser.mjs';
export const combinedChiefBrowser=dir=>async({store,root,credentials,choice,forbidden,phase,from,to})=>{
 let bridge,server;
 try{
  bridge=await createNativeWorkBrowser(root,()=>server);
  server=createSecureQAServer({store,origin:bridge.origin,cloudAiEnabled:false,editorAiEnabled:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return await bridge.inspectCombinedChiefAnalytics({...credentials,choice,forbidden,phase,from,to,dir});
 }finally{
  await bridge?.close();
  if(server?.listening)await new Promise(r=>{server.close(r);server.closeAllConnections?.()});
 }
};
