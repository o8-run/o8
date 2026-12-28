/** Without the "fix(area):" that commit titles start with, which leaves no room for the rest. */
export const plainTitle = (title: string) => {
  const plain = title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, "");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
};
export const nameOf = (repository: string) => repository.split("/").at(-1) ?? repository;
