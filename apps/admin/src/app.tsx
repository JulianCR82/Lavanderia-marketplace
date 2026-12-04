import { AuthProvider, useAuth } from "./auth/auth-context";
import { LoginScreen } from "./auth/login-screen";
import { LaundriesScreen } from "./features/laundries/laundries-screen";

function SessionScreen() {
  const { profile } = useAuth();
  return profile ? <LaundriesScreen /> : <LoginScreen />;
}
export function App() {
  return (
    <AuthProvider>
      <SessionScreen />
    </AuthProvider>
  );
}
