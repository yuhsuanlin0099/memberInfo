/**
 * Firebase 與 Google 雲端硬碟設定。
 *
 * 1. 建好 Firebase 專案後，把主控台「專案設定 → 一般 → 你的應用程式」裡的
 *    firebaseConfig 內容貼到下面，取代 "請填入" 的字樣。
 * 2. 在 Google Cloud 建立 OAuth 用戶端 ID 後，填入 GOOGLE_CLIENT_ID（步驟見 README.md）。
 *
 * 這些值本來就是公開資訊，可以放進公開的 GitHub repo；
 * 資料安全由 firestore.rules（Firestore 安全規則）與 Google 授權負責。
 */
export const firebaseConfig = Object.freeze({
  apiKey: 'AIzaSyCc_IpRBOMH7UUtHBg4ppgNRF8D6OjPyLM',
  authDomain: 'tsbda-memberinfo.firebaseapp.com',
  projectId: 'tsbda-memberinfo',
  storageBucket: 'tsbda-memberinfo.firebasestorage.app',
  messagingSenderId: '537967458869',
  appId: '1:537967458869:web:40feef16bd9a83b09b4f7c'
});

/** Google Cloud OAuth 用戶端 ID（上傳憑證到雲端硬碟用），格式像 1234-abc.apps.googleusercontent.com。 */
export const GOOGLE_CLIENT_ID = '537967458869-r3d31huok5fscise7pic2c3cqftcc3cg.apps.googleusercontent.com';

/**
 * 允許登入的 Google 帳號。
 * 必須和 firestore.rules 裡的 email 一致；這裡只用來顯示提示，真正的把關在安全規則。
 */
export const ADMIN_EMAIL = 'bonjour0099@gmail.com';

/** 網站名稱。 */
export const SITE_TITLE = '中華民國基礎造形學會會務與財務管理系統';

/** 學會名稱與統一編號（用來檢查發票抬頭、列印單據）。 */
export const ORG_NAME = '中華民國基礎造形學會';
export const ORG_TAX_ID = '14699153';

/** 程式版本（設定頁會顯示）。 */
export const APP_VERSION = '2.1.0（2026-12-23）';
