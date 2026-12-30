import { O8SettingsSections } from "../../o8/webExtensions";
import type { O8SettingsPagePath } from "../../o8/webFeature";
import { SettingsPageContainer } from "../settings/settingsLayout";

/** A settings page that holds only oper8's own features. */
export function O8SettingsPage(props: { readonly page: O8SettingsPagePath }) {
  return (
    <SettingsPageContainer>
      <O8SettingsSections page={props.page} />
    </SettingsPageContainer>
  );
}
