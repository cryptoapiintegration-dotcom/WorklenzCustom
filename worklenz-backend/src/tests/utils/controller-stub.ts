/**
 * Replaces a controller class with a Proxy whose every static method answers 200 with the handler
 * name. Lets a spec mount the real router, validators and authorization middlewares and observe
 * whether a request got through to the handler.
 *
 * Usage (the factory must pull this in lazily because jest.mock calls are hoisted):
 *   jest.mock("../controllers/tasks-controller", () =>
 *     jest.requireActual("./utils/controller-stub").stubController("TasksController"));
 */
export const stubController = (name: string) => ({
  __esModule: true,
  default: new Proxy({}, {
    get: (_target, method) => {
      if (typeof method !== "string" || method === "then") return undefined;
      return (_req: unknown, res: { status: (c: number) => { send: (b: unknown) => unknown } }) =>
        res.status(200).send({ done: true, handler: `${name}.${method}` });
    },
  }),
});

/** A router that is never reached in a spec: keeps heavy sub-routers out of the module graph. */
export const stubRouter = () => ({
  __esModule: true,
  default: jest.requireActual("express").Router(),
});
