import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyAiBSXy6mmJdKtXKPaLMZJ1jPzoRdQvmYo",
  authDomain: "s1v1-attendance.firebaseapp.com",
  projectId: "s1v1-attendance",
  storageBucket: "s1v1-attendance.firebasestorage.app",
  messagingSenderId: "421337252901",
  appId: "1:421337252901:web:07a9dfbe6ea65500a2abcc"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
