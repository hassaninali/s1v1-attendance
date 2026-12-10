import "./style.css";
import { signInAnonymously } from "firebase/auth";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "./firebase.js";

const appElement = document.getElementById("app");

async function main() {
  try {
    console.log("[diag] auth ready start");
    await auth.authStateReady();
    console.log("[diag] auth ready", auth.currentUser?.uid ?? null);

    let user = auth.currentUser;

    if (!user) {
      console.log("[diag] signInAnonymously start");
      const credential = await signInAnonymously(auth);
      user = credential.user;
      console.log("[diag] signInAnonymously success", user.uid);
    } else {
      console.log("[diag] using existing user", user.uid);
    }

    console.log("[diag] token start");
    await user.getIdToken();
    console.log("[diag] token ready");

    console.log("[diag] getDocs start");
    const snapshot = await getDocs(collection(db, "classes"));
    console.log("[diag] getDocs resolved", snapshot.size);
    console.log("[diag] class count", snapshot.size);

    appElement.textContent = `تم الاتصال بنجاح! عدد الصفوف: ${snapshot.size}`;
    appElement.classList.add("success");
  } catch (error) {
    console.error("[diag] connection failed", error);
    appElement.textContent = `فشل الاتصال: ${error?.code || error?.message || error}`;
    appElement.classList.add("error");
  }
}

main();
