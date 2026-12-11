"""A deep Q-network in NumPy (docs/tutorial/09_deep_rl.md).

Q(s, .) is a multilayer perceptron with ReLU hidden layers. Training follows Mnih et al. (2015) with the
Double-DQN target of van Hasselt, Guez & Silver (2016):

    y = r + gamma (1 - done) Q_target(s', argmax_a Q_online(s', a)),
    loss = mean Huber(Q_online(s, a) - y),

an experience-replay buffer, a target network synchronised every ``target_every`` updates, and Adam (Kingma & Ba
2015). Backpropagation is written out by hand; ``grad_check`` compares it with central finite differences, and the
optional test in tests/test_dqn.py compares it with PyTorch autograd when torch is installed.

Inputs are scaled by fixed constants (no statistics from data), so evaluation never leaks information.
"""
from __future__ import annotations

import copy
import math

import numpy as np

FEATURE_SCALE = np.array([1.0, 1.0, 0.2, 1.0, 0.1, 0.2])   # time, inventory, spread, imbalance, move, far depth
REWARD_SCALE = 0.1                                          # bps -> network units


class MLP:
    def __init__(self, sizes: list[int], seed: int = 0):
        rng = np.random.default_rng(seed)
        self.params: list[np.ndarray] = []
        for a, b in zip(sizes[:-1], sizes[1:]):
            self.params.append(rng.standard_normal((a, b)) * math.sqrt(2.0 / a))   # He initialisation
            self.params.append(np.zeros(b))

    @property
    def n_layers(self) -> int:
        return len(self.params) // 2

    def forward(self, x: np.ndarray) -> tuple[np.ndarray, list]:
        h = x
        cache = [x]
        for i in range(self.n_layers):
            W, b = self.params[2 * i], self.params[2 * i + 1]
            z = h @ W + b
            h = np.maximum(z, 0.0) if i < self.n_layers - 1 else z
            cache.append(z)
        return h, cache

    def __call__(self, x: np.ndarray) -> np.ndarray:
        return self.forward(x)[0]

    def backward(self, cache: list, dout: np.ndarray) -> list[np.ndarray]:
        grads = [None] * len(self.params)
        dz = dout
        for i in range(self.n_layers - 1, -1, -1):
            h_prev = cache[0] if i == 0 else np.maximum(cache[i], 0.0)
            grads[2 * i] = h_prev.T @ dz
            grads[2 * i + 1] = dz.sum(axis=0)
            if i > 0:
                dh = dz @ self.params[2 * i].T
                dz = dh * (cache[i] > 0)
        return grads


class Adam:
    def __init__(self, params: list[np.ndarray], lr: float = 1e-3, b1: float = 0.9, b2: float = 0.999,
                 eps: float = 1e-8):
        self.lr, self.b1, self.b2, self.eps = lr, b1, b2, eps
        self.m = [np.zeros_like(p) for p in params]
        self.v = [np.zeros_like(p) for p in params]
        self.t = 0

    def step(self, params: list[np.ndarray], grads: list[np.ndarray]) -> None:
        self.t += 1
        c1 = 1 - self.b1 ** self.t
        c2 = 1 - self.b2 ** self.t
        for p, g, m, v in zip(params, grads, self.m, self.v):
            m *= self.b1
            m += (1 - self.b1) * g
            v *= self.b2
            v += (1 - self.b2) * g * g
            p -= self.lr * (m / c1) / (np.sqrt(v / c2) + self.eps)


def huber(err: np.ndarray, delta: float = 1.0) -> tuple[float, np.ndarray]:
    """Mean Huber loss and its gradient with respect to err."""
    a = np.abs(err)
    loss = np.where(a <= delta, 0.5 * err * err, delta * (a - 0.5 * delta))
    grad = np.where(a <= delta, err, delta * np.sign(err))
    return float(loss.mean()), grad / len(err)


def td_loss_and_grads(net: MLP, x: np.ndarray, a: np.ndarray, y: np.ndarray, delta: float = 1.0):
    q, cache = net.forward(x)
    err = q[np.arange(len(a)), a] - y
    loss, g = huber(err, delta)
    dout = np.zeros_like(q)
    dout[np.arange(len(a)), a] = g
    return loss, net.backward(cache, dout)


def grad_check(net: MLP, x: np.ndarray, a: np.ndarray, y: np.ndarray, h: float = 1e-6) -> float:
    """Largest relative difference between backprop and central finite differences over all parameters."""
    _, grads = td_loss_and_grads(net, x, a, y)
    worst = 0.0
    for p, g in zip(net.params, grads):
        it = np.nditer(p, flags=["multi_index"])
        for _ in it:
            i = it.multi_index
            old = p[i]
            p[i] = old + h
            lp, _ = td_loss_and_grads(net, x, a, y)
            p[i] = old - h
            lm, _ = td_loss_and_grads(net, x, a, y)
            p[i] = old
            num = (lp - lm) / (2 * h)
            worst = max(worst, abs(num - g[i]) / max(1e-8, abs(num) + abs(g[i])))
    return worst


class ReplayBuffer:
    def __init__(self, n_in: int, size: int, seed: int = 0):
        self.x = np.zeros((size, n_in))
        self.a = np.zeros(size, dtype=int)
        self.r = np.zeros(size)
        self.x2 = np.zeros((size, n_in))
        self.d = np.zeros(size)
        self.size, self.n, self.i = size, 0, 0
        self.rng = np.random.default_rng(seed)

    def add(self, x, a, r, x2, d) -> None:
        j = self.i
        self.x[j], self.a[j], self.r[j], self.x2[j], self.d[j] = x, a, r, x2, d
        self.i = (j + 1) % self.size
        self.n = min(self.n + 1, self.size)

    def sample(self, k: int):
        j = self.rng.integers(0, self.n, size=k)
        return self.x[j], self.a[j], self.r[j], self.x2[j], self.d[j]


class DQN:
    def __init__(self, n_in: int = 6, n_actions: int = 5, hidden=(64, 64), lr: float = 5e-4, gamma: float = 1.0,
                 double: bool = True, target_every: int = 500, batch: int = 64, buffer: int = 50_000,
                 huber_delta: float = 1.0, seed: int = 0):
        self.net = MLP([n_in, *hidden, n_actions], seed)
        self.target = copy.deepcopy(self.net)
        self.opt = Adam(self.net.params, lr)
        self.buf = ReplayBuffer(n_in, buffer, seed + 1)
        self.gamma, self.double, self.target_every, self.batch = gamma, double, target_every, batch
        self.delta = huber_delta
        self.updates = 0
        self.n_actions = n_actions
        self.rng = np.random.default_rng(seed + 2)

    @staticmethod
    def prep(f: np.ndarray) -> np.ndarray:
        return np.clip(np.nan_to_num(np.asarray(f, dtype=float) * FEATURE_SCALE), -5.0, 5.0)

    def q(self, f: np.ndarray) -> np.ndarray:
        return self.net(self.prep(f)[None, :])[0]

    def policy(self, f: np.ndarray) -> int:
        return int(np.argmax(self.q(f)))

    def act(self, f: np.ndarray, eps: float) -> int:
        return int(self.rng.integers(self.n_actions)) if self.rng.random() < eps else self.policy(f)

    def save(self, path) -> None:
        np.savez_compressed(path, **{f"p{i}": p for i, p in enumerate(self.net.params)})

    @staticmethod
    def load(path) -> "DQN":
        with np.load(path) as z:
            params = [z[f"p{i}"].copy() for i in range(len(z.files))]
        sizes = [params[0].shape[0]] + [params[i].shape[1] for i in range(0, len(params), 2)]
        agent = DQN(n_in=sizes[0], n_actions=sizes[-1], hidden=tuple(sizes[1:-1]))
        agent.net.params = params
        agent.target = copy.deepcopy(agent.net)
        return agent

    def remember(self, f, a, r, f2, done) -> None:
        self.buf.add(self.prep(f), a, r * REWARD_SCALE, self.prep(f2), float(done))

    def train_step(self) -> float | None:
        if self.buf.n < max(self.batch, 1000):
            return None
        x, a, r, x2, d = self.buf.sample(self.batch)
        q2_t = self.target(x2)
        if self.double:
            a2 = self.net(x2).argmax(axis=1)
            nxt = q2_t[np.arange(len(a2)), a2]
        else:
            nxt = q2_t.max(axis=1)
        y = r + self.gamma * (1.0 - d) * nxt
        loss, grads = td_loss_and_grads(self.net, x, a, y, self.delta)
        self.opt.step(self.net.params, grads)
        self.updates += 1
        if self.updates % self.target_every == 0:
            self.target = copy.deepcopy(self.net)
        return loss


def train_dqn(env, seeds, agent: DQN | None = None, eps_start: float = 1.0, eps_end: float = 0.05,
              updates_per_step: int = 2, log_every: int = 250, seed: int = 0) -> tuple[DQN, list]:
    agent = agent or DQN(seed=seed)
    seeds = list(seeds)
    curve, block, losses = [], [], []
    for i, sd in enumerate(seeds):
        eps = eps_end + (eps_start - eps_end) * max(0.0, 1.0 - i / (0.6 * len(seeds)))
        f = env.reset(sd)
        if getattr(env, "valid", True):          # undefined arrival price (empty book at the start): skip
            ret = 0.0
            for k in range(env.cfg.n_steps):
                a = agent.act(f, eps)
                f2, r, done, _ = env.step(a)
                agent.remember(f, a, r, f2, done)
                ret += r
                for _ in range(updates_per_step):
                    lo = agent.train_step()
                    if lo is not None:
                        losses.append(lo)
                f = f2
                if done:
                    break
            block.append(ret)
        if (i + 1) % log_every == 0:
            curve.append((i + 1, float(np.mean(block)), eps, float(np.mean(losses[-500:])) if losses else math.nan))
            block = []
    return agent, curve
