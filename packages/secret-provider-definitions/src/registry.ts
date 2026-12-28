import { makeSecretProviderDefinitionRegistry } from "@oper8/secret-provider-core/shared/definition";
import * as OnePassword from "@oper8/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
