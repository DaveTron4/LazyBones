import type { ContainerRuntime, ContainerSpec, SidecarSpec } from './runtime.js';

/** In-memory ContainerRuntime for tests. Records every call. */
export class FakeRuntime implements ContainerRuntime {
  readonly calls: string[] = [];
  readonly pulled: string[] = [];
  spec: ContainerSpec | null = null;
  /** Running sidecars by name. */
  readonly sidecars = new Map<string, SidecarSpec>();
  running = false;
  logs = '';
  /** Set to make the next call of that method throw. */
  failOn: keyof ContainerRuntime | null = null;

  private check(method: keyof ContainerRuntime): void {
    this.calls.push(method);
    if (this.failOn === method) {
      this.failOn = null;
      throw new Error(`${method} failed`);
    }
  }

  pullImage(image: string): Promise<void> {
    this.check('pullImage');
    this.pulled.push(image);
    return Promise.resolve();
  }

  recreate(spec: ContainerSpec): Promise<void> {
    this.check('recreate');
    this.spec = spec;
    this.running = false;
    return Promise.resolve();
  }

  start(): Promise<void> {
    this.check('start');
    if (!this.spec) return Promise.reject(new Error('no such container'));
    this.running = true;
    return Promise.resolve();
  }

  stop(name: string): Promise<void> {
    this.check('stop');
    if (this.sidecars.delete(name)) return Promise.resolve();
    this.running = false;
    return Promise.resolve();
  }

  isRunning(): Promise<boolean> {
    this.check('isRunning');
    return Promise.resolve(this.running);
  }

  runSidecar(spec: SidecarSpec): Promise<void> {
    this.check('runSidecar');
    if (!this.running) return Promise.reject(new Error(`${spec.networkOf} is not running`));
    this.sidecars.set(spec.name, spec);
    return Promise.resolve();
  }

  logsTail(_name: string, lines: number): Promise<string> {
    this.check('logsTail');
    return Promise.resolve(this.logs.split('\n').slice(-lines).join('\n'));
  }
}
