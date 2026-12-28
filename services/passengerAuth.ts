import {
  auth,
  isAuthReady,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from '../firebase-config';
import { sendToBackend } from './api';
import { normalizePhone, isValidPhone } from '../utils/phone';

export interface PassengerAuthSuccess {
  needsPhone: false;
  phone: string;
  token: string;
  name: string;
  email: string;
  totalRides: number;
  memberSince?: string;
}

export interface PassengerNeedsPhone {
  needsPhone: true;
  firebaseUid: string;
  email: string;
  name: string;
  authProvider: string;
}

export type PassengerAuthResult = PassengerAuthSuccess | PassengerNeedsPhone;

const mapFirebaseAuthError = (error: unknown): string => {
  const code = (error as { code?: string } | null)?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'כתובת האימייל הזו כבר רשומה במערכת. נסו להתחבר.';
    case 'auth/invalid-email':
      return 'כתובת האימייל אינה תקינה.';
    case 'auth/weak-password':
      return 'הסיסמה חלשה מדי. יש לבחור סיסמה באורך 6 תווים לפחות.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'אימייל או סיסמה שגויים.';
    case 'auth/too-many-requests':
      return 'בוצעו יותר מדי ניסיונות. נסו שוב בעוד מספר דקות.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'התחברות עם Google בוטלה.';
    case 'auth/network-request-failed':
      return 'שגיאת רשת. בדקו את החיבור לאינטרנט ונסו שוב.';
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'שגיאה בתהליך האימות. נסו שוב.';
  }
};

const ensureAuthReady = () => {
  if (!isAuthReady() || !auth) {
    throw new Error('שירות האימות של Firebase אינו זמין כרגע.');
  }
};

const syncPassengerWithGas = async (
  idToken: string,
  options?: { phone?: string; name?: string }
): Promise<PassengerAuthResult> => {
  const payload: Record<string, string> = { idToken };
  if (options?.phone) payload.phone = normalizePhone(options.phone);
  if (options?.name) payload.name = options.name.trim().slice(0, 100);

  const response = await sendToBackend<PassengerAuthResult>('passengerFirebaseAuth', payload, {
    token: '',
    timeoutMs: 25_000,
  });
  if (!response.ok || !response.data) {
    throw new Error(response.error || 'לא ניתן לסנכרן את פרטי הנוסע עם השרת');
  }
  return response.data;
};

export async function registerPassengerWithEmail(params: {
  name: string;
  phone: string;
  email: string;
  password: string;
}): Promise<PassengerAuthResult> {
  ensureAuthReady();
  const cleanName = params.name.trim().slice(0, 100);
  const cleanEmail = params.email.trim().toLowerCase();
  const normalizedPhone = normalizePhone(params.phone);

  if (cleanName.length < 2) throw new Error('שם מלא חייב להכיל לפחות 2 תווים');
  if (!isValidPhone(normalizedPhone)) throw new Error('מספר טלפון לא תקין');
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('כתובת אימייל לא תקינה');
  }
  if (params.password.length < 6) {
    throw new Error('הסיסמה חייבת להכיל לפחות 6 תווים');
  }

  try {
    const credential = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
    await updateProfile(credential.user, { displayName: cleanName }).catch(() => {});
    const idToken = await credential.user.getIdToken(true);
    return await syncPassengerWithGas(idToken, {
      phone: normalizedPhone,
      name: cleanName,
    });
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

export async function loginPassengerWithEmail(params: {
  email: string;
  password: string;
}): Promise<PassengerAuthResult> {
  ensureAuthReady();
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('כתובת אימייל לא תקינה');
  }
  if (!params.password) {
    throw new Error('יש להזין סיסמה');
  }

  try {
    const credential = await signInWithEmailAndPassword(auth, cleanEmail, params.password);
    const idToken = await credential.user.getIdToken(true);
    return await syncPassengerWithGas(idToken);
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

export async function loginPassengerWithGoogle(): Promise<PassengerAuthResult | null> {
  ensureAuthReady();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken(true);
    return await syncPassengerWithGas(idToken);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code || '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw new Error(mapFirebaseAuthError(error));
  }
}

export async function checkGoogleRedirectResult(): Promise<PassengerAuthResult | null> {
  if (!isAuthReady() || !auth) return null;
  try {
    const result = await getRedirectResult(auth);
    if (!result?.user) return null;
    const idToken = await result.user.getIdToken(true);
    return await syncPassengerWithGas(idToken);
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

export async function completePassengerPhoneRegistration(params: {
  phone: string;
  name?: string;
}): Promise<PassengerAuthResult> {
  ensureAuthReady();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('התחברות Firebase פגה. יש להתחבר מחדש.');
  }
  const normalizedPhone = normalizePhone(params.phone);
  if (!isValidPhone(normalizedPhone)) {
    throw new Error('מספר טלפון לא תקין');
  }
  const cleanName = params.name?.trim().slice(0, 100);
  if (cleanName) {
    await updateProfile(currentUser, { displayName: cleanName }).catch(() => {});
  }
  const idToken = await currentUser.getIdToken(true);
  return await syncPassengerWithGas(idToken, {
    phone: normalizedPhone,
    name: cleanName || currentUser.displayName || undefined,
  });
}

export async function resetPassengerPasswordEmail(email: string): Promise<void> {
  ensureAuthReady();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('יש להזין כתובת אימייל תקינה לאיפוס סיסמה');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (error) {
    throw new Error(mapFirebaseAuthError(error));
  }
}

export async function signOutFirebasePassenger(): Promise<void> {
  if (isAuthReady() && auth?.currentUser) {
    await signOut(auth).catch(() => {});
  }
}
