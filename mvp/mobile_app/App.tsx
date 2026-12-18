/** Корневой компонент мобильного приложения клиента (mobile_app). */

import { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Provider } from "react-redux";
import { RootNavigator } from "./src/navigation/RootNavigator";
import { bootstrapSession } from "./src/store/sessionSlice";
import { store, useMobDispatch, useMobSelector } from "./src/store/store";

function AppBootstrap() {
  const dispatch = useMobDispatch();
  const themeMode = useMobSelector((s) => s.session.themeMode);

  useEffect(() => {
    void dispatch(bootstrapSession());
  }, [dispatch]);

  return (
    <>
      <StatusBar style={themeMode === "dark" ? "light" : "dark"} />
      <RootNavigator />
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Provider store={store}>
        <AppBootstrap />
      </Provider>
    </SafeAreaProvider>
  );
}
