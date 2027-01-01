export const saveMutationKeyPrefix = ["save-transform"];
export const saveMutationKey = (transformId: number) => [...saveMutationKeyPrefix, transformId];
