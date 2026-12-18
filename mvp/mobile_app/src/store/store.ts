/** Корневой Redux store мобильного приложения и связывание с mob_api_client. */

import { configureStore } from "@reduxjs/toolkit";
import { useDispatch, useSelector, type TypedUseSelectorHook } from "react-redux";
import { configureApiClient } from "../infrastructure/apiClient";
import catalogReducer from "./catalogSlice";
import notificationsReducer from "./notificationsSlice";
import passReducer from "./passSlice";
import sessionReducer, { clearSessionState } from "./sessionSlice";

export const store = configureStore({
  reducer: {
    session: sessionReducer,
    catalog: catalogReducer,
    pass: passReducer,
    notifications: notificationsReducer,
  },
});

configureApiClient({
  getToken: () => store.getState().session.token,
  onUnauthorized: () => {
    store.dispatch(clearSessionState());
  },
});

export type MobRootState = ReturnType<typeof store.getState>;
export type MobDispatch = typeof store.dispatch;

export const useMobDispatch: () => MobDispatch = useDispatch;
export const useMobSelector: TypedUseSelectorHook<MobRootState> = useSelector;
