# RetryQueue

Provides durable retries with a queue held in `localStorage` (with graceful fallbacks to memory when necessary).

## How It Works

Each page maintains its own list of queued and in-progress tasks, while constantly refreshing its ack time.

When a page goes away, it leaves the ID of its queue in `sessionStorage`. The next page in the same browser tab takes over that queue at once, and puts its tasks before its own. It sends an unfinished batch of that queue as it is. This works only if both `localStorage` and `sessionStorage` are available.

Any other page takes over the queue after a while. With the default timers, every 3s each page looks for queues that haven't updated their ack for 3s, and checks on them for 1 more second. If the ack of such a queue still doesn't change, the page removes that queue, claims all its queued tasks, and retries all its in-progress tasks.

When a page takes over a queue, it decides when to retry each task by its last attempt:

- Never attempted: at once. With batching on, a task from an unfinished batch joins the page's own batch instead, unless the previous page of the same tab left it.
- Answered by the server (e.g., 429 or 5xx): when the rest of its delay has passed. The time without an open page counts.
- No answer (e.g., a network error, a timeout, or a page that went away before the answer): at once. If the task was not due yet and this attempt gets no answer either, it doesn't count towards `maxAttempts`: the task keeps its attempt number and its planned retry time.

### Sequential delivery

By default, the queue processes up to `maxItems` tasks at the same time, and sorts the waiting ones by the time they are due. With `sequentialDelivery: true`, it keeps them in order instead:

- It processes one task at a time. The next one starts only when that one succeeds or gets no more retries.
- A failed task goes back to the front, unchanged. The others wait until it is due again. When the browser is back online, the first task is retried early if its last attempt got no answer.
- Tasks from the previous page of the same browser tab go before the page's own. Tasks from any other queue go after the ones that are waiting then. With batching, they can go before the events of a batch that is not closed yet.
- `maxItems` limits the waiting events, including those inside batches. The oldest ones are dropped first, even a failed task at the front. So, keep it well above the batch size.

When a batch closes, it is split by identifier. So, only the order of the events with the same identifier is kept inside it.

## API

### new RetryQueue(name, [opts], processFunc(item, done(err, res)))

You can omit the `opts` argument to initialize the queue with defaults:

```javascript
var queue = new RetryQueue('my_queue_name', function process(item, done) {
  sendAsync(item, function (err, res) {
    if (err) return done(err);
    done(null, res);
  });
});

queue.start();
```

### Options

The queue can be initialized with the following options (_defaults shown_):

```js
var options = {
  minRetryDelay: 1000,   // min retry delay in ms (used in exp. backoff calcs)
  maxRetryDelay: 30000,  // max retry delay in ms (used in exp. backoff calcs)
  backoffFactor: 2,      // exponential backoff factor (attempts^n)
  backoffJitter: 0,      // jitter factor for backoff calcs (0 is usually fine)
  maxItems: Infinity     // queue high water mark (we suggest 100 as a max)
  sequentialDelivery: false // process one item at a time, in order (see below)
  maxAttempts: Infinity  // max retry attempts before discarding
};

var queue = new RetryQueue('my_queue_name', options, (item, done) => {
  sendAsync(item, (err, res) => {
    if (err) return done(err);
    done(null, res);
  });
});

queue.start();
```

### .addItem(item, [identifier])

Adds an item to the queue

```javascript
queue.addItem({ a: 'b' });
```

When batching is enabled, items with different identifiers, attempt numbers or retry reasons are never put in the same batch.

```javascript
queue.addItem({ a: 'b' }, 'visitor-1');
```

### .getDelay `(attemptNumber) -> ms`

Can be overridden to provide a custom retry delay in ms. You'll likely want to use the queue instance's backoff constants here.

```js
this.backoff = {
  MIN_RETRY_DELAY: opts.minRetryDelay || 1000,
  MAX_RETRY_DELAY: opts.maxRetryDelay || 30000,
  FACTOR: opts.backoffFactor || 2,
  JITTER: Math.min(Math.max(opts.backoffJitter ?? 0, 0), 1),
};
```

Default implementation:

```javascript
queue.getDelay = function (attemptNumber) {
  // Leave headroom for +jitter so the jittered delay stays within MAX_RETRY_DELAY
  var cap = Math.floor(this.backoff.MAX_RETRY_DELAY / (1 + this.backoff.JITTER));
  var ms = Math.min(
    Number(
      (this.backoff.MIN_RETRY_DELAY * Math.pow(this.backoff.FACTOR, attemptNumber - 1)).toPrecision(
        1,
      ),
    ),
    cap,
  );
  if (this.backoff.JITTER) {
    var rand = Math.random();
    var deviation = Math.floor(rand * this.backoff.JITTER * ms);
    if (Math.floor(rand * 10) < 5) {
      ms -= deviation;
    } else {
      ms += deviation;
    }
  }
  return Math.min(ms, this.backoff.MAX_RETRY_DELAY);
};
```

### .shouldRetry `(item, attemptNumber, error) -> boolean`

Can be overridden to provide custom logic for whether to requeue the item. You'll likely want to use the queue instance's `maxAttempts` variable (which is overridable via constructor's `opts` argument).

**Default**:

```js
queue.shouldRetry = function (item, attemptNumber, error) {
  if (attemptNumber > this.maxAttempts) return false;
  return true;
};
```

You may also want to selectively retry based on error returned by your process function or something in the item itself.

**Override Example**:

```javascript
queue.shouldRetry = function (item, attemptNumber, error) {
  // max attempts
  if (attemptNumber > this.maxAttempts) return false;

  // based on something in the item itself
  if (new Date(item.timestamp) - new Date() > 86400000) return false;

  // selective error handling
  if (error.code === '429') return false;

  return true;
};
```

### .start

Starts the queue processing items. Anything added before calling `.start` will be queued until `.start` is called.

```javascript
queue.start();
```

### .stop

Stops the queue from processing. Any retries queued may be picked claimed by another queue after a timeout.

```javascript
queue.stop();
```

### .retryNow

Retries the waiting items right away, up to the number of free slots (`maxItems` minus the items in progress and those already due). With `sequentialDelivery`, it retries only the first item, if nothing is in progress. The rest keep their delay, and so do items whose last attempt was answered by the server (for example, with 429 or 5xx). The early attempt counts towards `maxAttempts`. If it gets no response either, the item goes back to its original retry time, or is retried right away if that time has passed. Does nothing if the queue is not started. `XhrQueue` calls it when the browser comes back online.

```javascript
queue.retryNow();
```
