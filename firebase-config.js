// إعدادات Firebase (ليست سرية؛ الحماية الحقيقية في قواعد الأمان database.rules.json)
export const firebaseConfig = {
  apiKey: "AIzaSyBh6kf_QXhzJ2YDHJ6A8rKTl9IF6Yle9zE",
  authDomain: "acrow-attendance.firebaseapp.com",
  databaseURL: "https://acrow-attendance-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "acrow-attendance",
  storageBucket: "acrow-attendance.firebasestorage.app",
  messagingSenderId: "864462229382",
  appId: "1:864462229382:web:ba567c5c4f3a301ab3a607"
};

// معرّف المدير الرئيسي (UID). هو معرّف وليس كلمة سر، ولا يمكن انتحاله.
export const SUPER_ADMIN_UID = "sBkK9eErhFZgaia9ulrE5qVIQif2";
