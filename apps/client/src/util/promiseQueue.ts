export class KeyedPromiseQueue {
    private queue: Record<string, Promise<void>> = {};
    add(key: string, task: () => Promise<void>) {
        const prev = this.queue[key] || Promise.resolve();
        const next = prev.then(task).catch(e => console.error(e)).finally(() => {
            if (this.queue[key] === next) delete this.queue[key];
        });
        this.queue[key] = next;
        return next;
    }
}