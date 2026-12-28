/**
 * Firebase Configuration for Push Notifications (FCM)
 * 
 * Instructions:
 * 1. Go to Firebase Console: https://console.firebase.google.com/
 * 2. Create a new project (or use existing)
 * 3. Add a Web App to the project
 * 4. Copy the firebaseConfig values below
 * 5. Go to Project Settings > Cloud Messaging and generate a VAPID key
 * 6. Paste the VAPID key in the vapidKey field below
 */

// Replace these values with your Firebase project configuration
const defaultProjectId = 'taxibot-ce8d1';
const defaultDatabaseURL = 'https://taxibot-ce8d1-default-rtdb.europe-west1.firebasedatabase.app';
const defaultApiKey = 'AIzaSyDKAoRrlJSMbnESdvPhMyuTsZvoneuAdKc';
const defaultAuthDomain = 'taxibot-ce8d1.firebaseapp.com';
const defaultStorageBucket = 'taxibot-ce8d1.firebasestorage.app';
const defaultMessagingSenderId = '198426260148';
const defaultAppId = '1:198426260148:web:8d6c6befd202604f92dde1';
const defaultMeasurementId = 'G-HRV4D66FFS';

export const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || defaultApiKey,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || defaultAuthDomain,
    databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || defaultDatabaseURL,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || defaultProjectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || defaultStorageBucket,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultMessagingSenderId,
    appId: import.meta.env.VITE_FIREBASE_APP_ID || defaultAppId,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || defaultMeasurementId
};

// VAPID Key for Push Notifications (Cloud Messaging > Web Push certificates)
export const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY || '';

import { initializeApp, getApps } from "firebase/app";
import { getDatabase, Database } from "firebase/database";
import {
    getAuth,
    signInWithCustomToken,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    updateProfile,
    GoogleAuthProvider,
    signInWithPopup,
    signInWithRedirect,
    getRedirectResult,
    signOut,
    Auth
} from "firebase/auth";

export type FirebaseInitStatus = 'initializing' | 'ready' | 'error';
export interface FirebaseInitResult {
    status: FirebaseInitStatus;
    error: string | null;
}

let app: any = null;
let db: Database = null as unknown as Database;
let auth: Auth = null as unknown as Auth;
let initStatus: FirebaseInitStatus = 'initializing';
let initError: string | null = null;

try {
    const requiredFields = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'] as const;
    const missingFields = requiredFields.filter(field => !firebaseConfig[field]?.trim());
    if (missingFields.length > 0) {
        throw new Error(`Missing Firebase configuration: ${missingFields.join(', ')}.`);
    }

    const existingApp = getApps().find(candidate => candidate.name === '[DEFAULT]');
    if (existingApp) {
        const mismatchedField = (Object.keys(firebaseConfig) as Array<keyof typeof firebaseConfig>)
            .find(field => existingApp.options[field] !== firebaseConfig[field]);
        if (mismatchedField) {
            throw new Error(`Existing Firebase app configuration does not match ${mismatchedField}.`);
        }
    }

    app = existingApp || initializeApp(firebaseConfig);
    db = getDatabase(app);
    auth = getAuth(app);
    initStatus = 'ready';
} catch (e: any) {
    console.error("❌ [Firebase] Critical Initialization Error:", e);
    initStatus = 'error';
    initError = e?.message || String(e);
    app = null;
    db = null as unknown as Database;
    auth = null as unknown as Auth;
}

export {
    app,
    db,
    auth,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    updateProfile,
    GoogleAuthProvider,
    signInWithPopup,
    signInWithRedirect,
    getRedirectResult,
    signOut
};

/** Returns detailed initialization status and error if any. */
export const getFirebaseInitStatus = (): FirebaseInitResult => ({
    status: initStatus,
    error: initError
});

/** Returns true only when the Realtime Database was initialised successfully. */
export const isDbReady = (): boolean =>
    initStatus === 'ready' && db != null;

/** Returns true only when Firebase Auth is ready. */
export const isAuthReady = (): boolean =>
    initStatus === 'ready' && auth != null;

/** Returns true when the Firebase Auth session used by Realtime Database rules exists. */
export const isFirebaseSessionAuthenticated = (): boolean =>
    isAuthReady() && auth.currentUser != null;

export const authenticateFirebase = async (customToken: string): Promise<boolean> => {
    if (!auth || initStatus !== 'ready') {
        console.warn("⚠️ [Firebase] Cannot authenticate: Firebase Auth is not initialized");
        return false;
    }
    try {
        await signInWithCustomToken(auth, customToken);
        console.log("Firebase Authenticated Securely via Custom Token");
        return true;
    } catch (e: any) {
        if (e?.code === 'auth/invalid-api-key') {
            initStatus = 'error';
            initError = 'Firebase rejected the configured API key (auth/invalid-api-key).';
            app = null;
            db = null as unknown as Database;
            auth = null as unknown as Auth;
            console.error("❌ [Firebase] Initialization marked failed after invalid API key response.");
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new Event('firebase-init-error'));
            }
            return false;
        }
        if (e?.code === 'auth/identity-toolkit-api-has-not-been-used-in-project' || 
            e?.message?.includes('identity-toolkit-api') ||
            e?.message?.includes('403')) {
            console.warn("Firebase Identity Toolkit API not enabled. Real-time features degraded; GAS backend is still functional.", 
                e?.message || e);
        } else {
            console.warn("Firebase Custom Auth Failed", e?.message || e);
        }
        return false;
    }
};

// Check if Firebase is configured
export const isFirebaseConfigured = () => {
    return initStatus === 'ready' && !!firebaseConfig.apiKey;
};
