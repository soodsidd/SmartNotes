export function withFileMutation<T>(filePath: string, operation: () => Promise<T>): Promise<T>;
export function resetFileMutationQueuesForTesting(): void;
