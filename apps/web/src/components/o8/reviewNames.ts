export const nameOf = (repository: string) => repository.split("/").at(-1) ?? repository;
