// 讓 node 測試可以載入 worker 裡 import 的圖片
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`export async function load(u,c,n){return u.endsWith(".jpg")?{format:"module",shortCircuit:true,source:"export default new ArrayBuffer(8)"}:n(u,c)}`));
