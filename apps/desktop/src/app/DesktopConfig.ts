import { OtlpHeadersFromString, OtlpProtocol } from "@oper8/shared/observability";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";

const trimNonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

export const trimmedString = (name: string) =>
  Config.String(name).pipe(Config.option, Config.map(Option.flatMap(trimNonEmptyOption)));

/** The XDG spec ignores relative base directories; using one would follow the working directory. */
export const xdgBaseDirectory = (name: string) =>
  trimmedString(name).pipe(Config.map(Option.filter((value) => value.startsWith("/"))));

const optionalBoolean = (name: string) =>
  Config.Boolean(name).pipe(Config.option, Config.map(Option.getOrElse(() => false)));

const commaSeparatedStrings = (name: string) =>
  trimmedString(name).pipe(
    Config.map(
      Option.match({
        onNone: () => [],
        onSome: (value) =>
          value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0),
      }),
    ),
  );

const compactEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

export const DesktopConfig = Config.all({
  appDataDirectory: trimmedString("APPDATA"),
  xdgConfigHome: xdgBaseDirectory("XDG_CONFIG_HOME"),
  xdgDataHome: xdgBaseDirectory("XDG_DATA_HOME"),
  oper8Home: trimmedString("OPER8_HOME"),
  devServerUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option),
  /** Development only: its own profile, so side-by-side dev windows don't share one or its lock. */
  userDataDirectoryOverride: trimmedString("OPER8_DESKTOP_USER_DATA_DIR"),
  appUserModelIdOverride: trimmedString("OPER8_DESKTOP_APP_USER_MODEL_ID"),
  devRemoteOper8ServerEntryPath: trimmedString("OPER8_DEV_REMOTE_OPER8_SERVER_ENTRY_PATH"),
  configuredBackendPort: Config.Port("OPER8_PORT").pipe(Config.option),
  commitHashOverride: trimmedString("OPER8_COMMIT_HASH"),
  desktopLanHostOverride: trimmedString("OPER8_DESKTOP_LAN_HOST"),
  desktopHttpsEndpointUrls: commaSeparatedStrings("OPER8_DESKTOP_HTTPS_ENDPOINTS"),
  otlpTracesUrl: trimmedString("OPER8_OTLP_TRACES_URL"),
  otlpMetricsUrl: trimmedString("OPER8_OTLP_METRICS_URL"),
  otlpLogsUrl: trimmedString("OPER8_OTLP_LOGS_URL"),
  otlpExportIntervalMs: Config.Int("OPER8_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "OPER8_OTLP_HEADERS").pipe(Config.option),
  otlpProtocol: Config.schema(OtlpProtocol, "OPER8_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  desktopLauncherPath: trimmedString("OPER8_DESKTOP_LAUNCHER_PATH"),
  appImagePath: trimmedString("APPIMAGE"),
  disableAutoUpdate: optionalBoolean("OPER8_DISABLE_AUTO_UPDATE"),
  mockUpdates: optionalBoolean("OPER8_DESKTOP_MOCK_UPDATES"),
  mockUpdateServerPort: Config.Port("OPER8_DESKTOP_MOCK_UPDATE_SERVER_PORT").pipe(
    Config.withDefault(3000),
  ),
});

export const layerTest = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: compactEnv(env) }));
