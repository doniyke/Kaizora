// Google's Picker, loaded on demand: lets a client choose the Drive files to
// import. The connection only holds the drive.file scope, so these picks are
// exactly what KAIZORA can read.

import type { PickedDriveFile } from "@/lib/agency/connectors/pickedFiles";

interface PickerDoc {
  id: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number | string;
}

interface PickerCallbackData {
  action: string;
  docs?: PickerDoc[];
}

interface DocsView {
  setIncludeFolders(included: boolean): DocsView;
  setSelectFolderEnabled(enabled: boolean): DocsView;
  setEnableDrives(enabled: boolean): DocsView;
  setMode(mode: string): DocsView;
}

interface PickerBuilder {
  addView(view: DocsView): PickerBuilder;
  enableFeature(feature: string): PickerBuilder;
  setAppId(appId: string): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setTitle(title: string): PickerBuilder;
  setMaxItems(max: number): PickerBuilder;
  setCallback(callback: (data: PickerCallbackData) => void): PickerBuilder;
  build(): { setVisible(visible: boolean): void };
}

/** The slice of google.picker this page uses. */
interface GooglePickerApi {
  PickerBuilder: new () => PickerBuilder;
  DocsView: new (viewId?: string) => DocsView;
  ViewId: { DOCS: string };
  DocsViewMode: { LIST: string };
  Feature: { MULTISELECT_ENABLED: string; SUPPORT_DRIVES: string };
  Action: { PICKED: string; CANCEL: string };
}

type PickerWindow = Window & {
  gapi?: { load(name: string, callback: () => void): void };
  google?: { picker?: GooglePickerApi };
};

let loading: Promise<GooglePickerApi> | null = null;

function loadPicker(): Promise<GooglePickerApi> {
  const win = window as PickerWindow;
  if (win.google?.picker) return Promise.resolve(win.google.picker);

  loading ??= new Promise<GooglePickerApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => {
      win.gapi?.load("picker", () => {
        if (win.google?.picker) resolve(win.google.picker);
        else reject(new Error("Google Drive's file picker didn't load."));
      });
    };
    script.onerror = () => {
      loading = null;
      reject(new Error("Couldn't reach Google Drive. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export interface PickerCredentials {
  accessToken: string;
  developerKey: string;
  appId: string;
  maxItems: number;
}

/** Opens the Picker; resolves with the chosen files, or null if the client cancels. */
export async function pickDriveFiles(credentials: PickerCredentials): Promise<PickedDriveFile[] | null> {
  const picker = await loadPicker();

  // Folders are shown so people can browse into them, but only files can be
  // selected: drive.file grants the files picked, not a folder's contents.
  const myDrive = new picker.DocsView(picker.ViewId.DOCS)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(false)
    .setMode(picker.DocsViewMode.LIST);
  const sharedDrives = new picker.DocsView(picker.ViewId.DOCS)
    .setEnableDrives(true)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(false)
    .setMode(picker.DocsViewMode.LIST);

  return new Promise((resolve) => {
    new picker.PickerBuilder()
      .setAppId(credentials.appId)
      .setOAuthToken(credentials.accessToken)
      .setDeveloperKey(credentials.developerKey)
      .addView(myDrive)
      .addView(sharedDrives)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setMaxItems(credentials.maxItems)
      .setTitle("Choose the files to import into KAIZORA")
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) {
          resolve(
            (data.docs ?? []).map((doc) => ({
              id: doc.id,
              name: doc.name ?? doc.id,
              mimeType: doc.mimeType ?? null,
              sizeBytes: doc.sizeBytes != null ? Number(doc.sizeBytes) : null,
            })),
          );
        } else if (data.action === picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build()
      .setVisible(true);
  });
}
