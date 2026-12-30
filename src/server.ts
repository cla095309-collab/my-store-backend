import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { OrderModel } from './models/order.model';
import { VisitorModel } from './models/visitor.model';
import { jwtSign, jwtVerify } from './lib/jwt';
import { requireAdminAuth } from './middleware/adminAuth';
import { Server as SocketIOServer } from 'socket.io';
import productsRouter from './routers/products.route';
import orderRouter from './routers/order.route';
import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'node:stream';
import createStoreSettingsRouter from './routers/store-settings.route';
import createAdminSettingsRouter from './routers/admin-settings.route';
import { initializeAdminSettings } from './services/admin-settings.service';
import {
  getAdminSettings,
  verifyPassword,
} from './services/admin-settings.service';



dotenv.config({ path: path.resolve(__dirname, '../.env') });
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export const app = express();
const httpServer = http.createServer(app);

app.use(cors());
app.use(express.json());

mongoose.connect(process.env.MONGO_URI!)
  .then(async () => {
    console.log('MongoDB Connected');

    await initializeAdminSettings();

    console.log('Admin settings initialized');

    httpServer.listen(process.env.PORT || 3000, () => {
      console.log(`Server running on http://localhost:${process.env.PORT || 3000}`);
    });
  })
  .catch((err) => {
    console.error('Database connection or initialization failed:', err);
    process.exit(1);
  });


const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req: any, file: any, cb: any) => {
    const ok =
      typeof file?.mimetype === 'string' &&
      file.mimetype.startsWith('image/');

    cb(ok ? null : new Error('Only image uploads are allowed'), ok);
  },
});

function uploadBufferToCloudinary(buffer: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: 'my-store/products',
        resource_type: 'image',
        // Keep uploaded originals from making the inventory page and product
        // details unnecessarily heavy while preserving their aspect ratio.
        transformation: [
          { width: 1600, height: 1600, crop: 'limit' },
          { quality: 'auto', fetch_format: 'auto' },
        ],
      },
      (error, result) => {
        if (error) {
          reject(error);
          return;
        }

        if (!result?.secure_url) {
          reject(new Error('Cloudinary upload failed'));
          return;
        }

        resolve(result.secure_url);
      }
    );

    Readable.from(buffer).pipe(uploadStream);
  });
}

async function parseProductUpload(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  const contentType =
    typeof req.headers['content-type'] === 'string'
      ? req.headers['content-type']
      : '';

  if (!contentType.includes('multipart/form-data')) {
    next();
    return;
  }

  imageUpload.single('image')(req as any, res as any, async (err: any) => {
    if (err) {
      res.status(400).json({ message: err?.message ?? 'Upload failed' });
      return;
    }

    try {
      const file = (req as any).file;

      if (file?.buffer) {
        (req as any).cloudinaryImageUrl =
          await uploadBufferToCloudinary(file.buffer);
      }

      next();
    } catch (error) {
      console.error('Cloudinary upload error:', error);
      res.status(500).json({ message: 'Image upload failed' });
    }
  });
}

function getRequiredEnv(name: string): string {
  const v = process.env[name];
  if (typeof v === 'string' && v.trim() !== '') return v;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required env var: ${name}`);
  }
  return '';
}

function safeEqual(a: string, b: string): boolean {
  const ah = crypto.createHash('sha256').update(a, 'utf8').digest();
  const bh = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ah, bh);
}

const JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim() !== ''
    ? process.env.JWT_SECRET
    : process.env.NODE_ENV === 'production'
      ? getRequiredEnv('JWT_SECRET')
      : 'dev_jwt_secret_change_me_please_32_chars_min';

const ADMIN_EMAIL =
  process.env.ADMIN_EMAIL && process.env.ADMIN_EMAIL.trim() !== ''
    ? process.env.ADMIN_EMAIL
    : process.env.NODE_ENV === 'production'
      ? getRequiredEnv('ADMIN_EMAIL')
      : 'admin@example.com';

const ADMIN_PASSWORD =
  process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== ''
    ? process.env.ADMIN_PASSWORD
    : process.env.NODE_ENV === 'production'
      ? getRequiredEnv('ADMIN_PASSWORD')
      : 'admin123';

const requireAdmin = requireAdminAuth(JWT_SECRET);

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
  },
});

function broadcastVisitorsCount(): void {
  const count = io.sockets.adapter.rooms.get('visitors')?.size ?? 0;
  io.to('admins').emit('visitors:count', { count });
}

io.on('connection', (socket) => {
  console.log('New socket connection:', socket.id);
  const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';

  if (token.trim() !== '') {
    try {
      const { payload } = jwtVerify<any>(token, JWT_SECRET);
      if (payload?.sub === 'admin' && payload?.role === 'admin') {
        socket.join('admins');
        socket.data.role = 'admin';
        broadcastVisitorsCount();
        socket.on('disconnect', () => {
          // no-op; keep in case we add admin count later
        });
        return;
      }
    } catch {
      // fall through to visitor
    }
  }

  socket.join('visitors');
  socket.data.role = 'visitor';
  console.log('VISITOR JOINED:', {
  socketId: socket.id,
  role: socket.data.role,
  visitorsCount: io.sockets.adapter.rooms.get('visitors')?.size ?? 0
});
  broadcastVisitorsCount();

  socket.on('disconnect', (reason) => {
   console.log('SOCKET DISCONNECTED:', socket.id, reason); 
    broadcastVisitorsCount();
  });
});

function detectDevice(userAgent?: string): string {
  const ua = (userAgent ?? '').toLowerCase();

  if (ua.includes('ipad') || ua.includes('tablet')) return 'tablet';
  if (
    ua.includes('mobi') ||
    ua.includes('mobile') ||
    ua.includes('android') ||
    ua.includes('iphone')
  ) {
    return 'mobile';
  }

  return 'desktop';
}

function getClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff[0] : xff;

  const fromHeader = raw?.split(',')[0]?.trim();
  return fromHeader || req.ip || req.socket.remoteAddress || 'unknown';
}

async function sendWhatsAppOrderNotification(order: any): Promise<void> {
  const enabled = (process.env.ENABLE_WHATSAPP_NOTIFICATIONS ?? '').toLowerCase() === 'true';
  if (!enabled) return;

  const token = process.env.WHATSAPP_TOKEN ?? '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID ?? '';
  const to = process.env.WHATSAPP_TO ?? '';

  if (!token || !phoneNumberId || !to) return;

  const body =
    `New order received\\n` +
    `Customer: ${order?.customerName ?? '-'}\\n` +
    `Phone: ${order?.phone ?? '-'}\\n` +
    `Product: ${order?.product ?? '-'}\\n` +
    `Qty: ${order?.quantity ?? '-'}\\n` +
    `Status: ${order?.status ?? '-'}`;

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body },
    }),
  });

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    console.log('WhatsApp notify failed', resp.status, txt);
  }
}




// auth
app.post('/api/auth/login', async (req, res) => {
  try {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';

    const password =
      typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    if (!email || !password) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const settings = await getAdminSettings();

    if (
      !settings ||
      email !== settings.email ||
      !verifyPassword(password, settings.passwordHash)
    ) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const expiresInSeconds = 60 * 60 * 24 * 7;

    const token = jwtSign(
      {
        sub: 'admin',
        role: 'admin',
        email: settings.email,
      },
      JWT_SECRET,
      { expiresInSeconds }
    );

    return res.json({ token, expiresInSeconds });
  } catch (error) {
    console.error('Admin login error:', error);
    return res.status(500).json({ message: 'Login failed' });
  }
});
 





app.get('/api/auth/me', requireAdmin, async (req, res) => {
  return res.json({ admin: req.admin });
});

// Upload one image (admin only)
app.post('/api/uploads/image', requireAdmin, (req, res) => {
  imageUpload.single('image')(req as any, res as any, async (err: any) => {
    if (err) {
      return res.status(400).json({
        message: err?.message ?? 'Upload failed',
      });
    }

    try {
      const file = (req as any).file;

      if (!file?.buffer) {
        return res.status(400).json({ message: 'image is required' });
      }

      const url = await uploadBufferToCloudinary(file.buffer);

      return res.json({ url });
    } catch (error) {
      console.error('Cloudinary upload error:', error);
      return res.status(500).json({ message: 'Image upload failed' });
    }
  });
});

// Upload multiple images (admin only)
app.post('/api/uploads/images', requireAdmin, (req, res) => {
  imageUpload.array('images', 20)(req as any, res as any, async (err: any) => {
    if (err) {
      return res.status(400).json({
        message: err?.message ?? 'Upload failed',
      });
    }

    try {
      const files = (req as any).files as Express.Multer.File[] | undefined;

      if (!files || files.length === 0) {
        return res.status(400).json({
          message: 'images are required',
        });
      }

      const urls = await Promise.all(
        files.map((file) => uploadBufferToCloudinary(file.buffer))
      );

      return res.json({ urls });
    } catch (error) {
      console.error('Cloudinary upload error:', error);
      return res.status(500).json({ message: 'Images upload failed' });
    }
  });
});

// visit tracking
app.post('/api/visit/start', async (req, res) => {
  try {
    // Never create analytics visits from an authenticated admin session.
    // This is enforced server-side as a second line of defense in case the
    // client starts tracking before the router finishes resolving the route.
    const authorization = req.headers.authorization ?? '';
    const adminToken = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';

    if (adminToken) {
      try {
        const { payload } = jwtVerify<any>(adminToken, JWT_SECRET);
        if (payload?.sub === 'admin' && payload?.role === 'admin') {
          return res.status(403).json({ message: 'Admin sessions are not tracked as visitors' });
        }
      } catch {
        // An invalid token is not an authenticated admin session; continue as
        // an anonymous request so normal public visitor tracking still works.
      }
    }

    const ip = getClientIp(req);

    const country =
      typeof req.body?.country === 'string'
        ? req.body.country
        : 'Unknown';

    const device =
      typeof req.body?.device === 'string' &&
      req.body.device.trim() !== ''
        ? req.body.device
        : detectDevice(req.headers['user-agent']);

    const allowedSources = [
      'Facebook',
      'TikTok',
      'Instagram',
      'Google',
      'YouTube',
      'Direct',
      'Other',
    ];

    const source = allowedSources.includes(req.body?.source)
      ? req.body.source
      : 'Direct';

   let referrer = 'Direct';

if (typeof req.body?.referrer === 'string') {
  const rawReferrer = req.body.referrer.trim();

  try {
    const url = new URL(rawReferrer);

    const hostname = url.hostname.toLowerCase();

    // Ignore internal store navigation and local development URLs
    const isInternal =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === req.hostname ;
      

    if (!isInternal) {
      referrer = hostname.slice(0, 500);
    }
  } catch {
    if (rawReferrer && rawReferrer.toLowerCase() !== 'direct') {
      referrer = rawReferrer.slice(0, 500);
    }
  }
}
    const visit = await VisitorModel.create({
      ip,
      country,
      device,
      source,
      referrer,
      startTime: new Date(),
    });

    res.json({ visitId: visit._id });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
});



app.post('/api/visit/end', async (req, res) => {
  
  try {
    const visitId = typeof req.body?.visitId === 'string' ? req.body.visitId : '';
    if (!visitId) {
      return res.status(400).json({ message: 'visitId is required' });
    }

    const visit = await VisitorModel.findById(visitId);
    if (!visit) {
      return res.status(404).json({ message: 'Visit not found' });
    }

    if (!visit.endTime) {
      visit.endTime = new Date();
      const durationSeconds = Math.max(
        0,
        Math.round((visit.endTime.getTime() - visit.startTime.getTime()) / 1000)
      );
      visit.duration = durationSeconds;
      await visit.save();
    }

    res.json({ message: 'Visit ended', visit });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
});


app.use('/api/products', parseProductUpload);
app.use('/api/products', productsRouter);
app.use('/api/orders', orderRouter); 
app.use('/api/settings', createStoreSettingsRouter(requireAdmin));
app.use('/api/admin-settings', createAdminSettingsRouter(requireAdmin));





// analytics
app.get('/api/analytics', requireAdmin, async (req, res) => {
  try {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);

    const [totalVisitors, visitorsToday, ordersToday] = await Promise.all([
      VisitorModel.countDocuments(),
      VisitorModel.countDocuments({ startTime: { $gte: todayStart } }),
      OrderModel.countDocuments({ orderDate: { $gte: todayStart } }),
    ]);

    const avgDurationAgg = await VisitorModel.aggregate<{ _id: null; avgSeconds: number }>([
      { $match: { duration: { $type: 'number', $gt: 0 } } },
      { $group: { _id: null, avgSeconds: { $avg: '$duration' } } },
    ]);
    const averageTimeOnSiteSeconds = Math.round(avgDurationAgg[0]?.avgSeconds ?? 0);

    // visitors per day (last 14 days)
    const sinceVisitors = new Date();
    sinceVisitors.setUTCDate(sinceVisitors.getUTCDate() - 13);
    sinceVisitors.setUTCHours(0, 0, 0, 0);

    const visitorsPerDayRaw = await VisitorModel.aggregate<{ _id: string; count: number }>([
      { $match: { startTime: { $gte: sinceVisitors } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$startTime' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const visitorsPerDayMap = new Map(visitorsPerDayRaw.map((d) => [d._id, d.count]));
    const visitorsPerDay: { date: string; count: number }[] = [];

    for (let i = 0; i < 14; i++) {
      const d = new Date(sinceVisitors);
      d.setUTCDate(sinceVisitors.getUTCDate() + i);
      const key = d.toISOString().slice(0, 10);
      visitorsPerDay.push({ date: key, count: visitorsPerDayMap.get(key) ?? 0 });
    }

    // orders per week (last 8 weeks)
    const sinceWeeks = new Date();
    sinceWeeks.setUTCDate(sinceWeeks.getUTCDate() - 7 * 7);
    sinceWeeks.setUTCHours(0, 0, 0, 0);

    const ordersPerWeekRaw = await OrderModel.aggregate<{
      _id: { year: number; week: number };
      count: number;
    }>([
      { $match: { orderDate: { $gte: sinceWeeks } } },
      {
        $group: {
          _id: { year: { $isoWeekYear: '$orderDate' }, week: { $isoWeek: '$orderDate' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.week': 1 } },
    ]);

    const ordersPerWeek = ordersPerWeekRaw.map((w) => ({
      label: `${w._id.year}-W${String(w._id.week).padStart(2, '0')}`,
      count: w.count,
    }));

    // "most viewed products" proxy: most ordered products
    const topProductsRaw = await OrderModel.aggregate<{ _id: string; count: number }>([
      { $group: { _id: '$product', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 7 },
    ]);

    const topProducts = topProductsRaw.map((p) => ({ product: p._id, count: p.count }));
    
    // Visitors by traffic source
const sourceTrafficRaw = await VisitorModel.aggregate<{
  _id: string;
  count: number;
}>([
  {
    $group: {
      _id: { $ifNull: ['$source', 'Other'] },
      count: { $sum: 1 },
    },
  },
  {
    $sort: { count: -1 },
  },
]);

const sourceTraffic = sourceTrafficRaw.map((item) => ({
  source: item._id,
  count: item.count,
}));

// Visitors by referrer
const referrerTrafficRaw = await VisitorModel.aggregate<{
  _id: string;
  count: number;
}>([
  {
    $group: {
      _id: {
        $ifNull: ['$referrer', 'Unknown'],
      },
      count: { $sum: 1 },
    },
  },
  {
    $sort: { count: -1 },
  },
]);

const referrerTraffic = referrerTrafficRaw.map((item) => ({
  referrer: item._id,
  count: item.count,
}));
// Orders by traffic source
const ordersBySourceRaw = await OrderModel.aggregate<{
  _id: string;
  count: number;
}>([
  {
    $group: {
      _id: { $ifNull: ['$source', 'Other'] },
      count: { $sum: 1 },
    },
  },
  {
    $sort: { count: -1 },
  },
]);

const ordersBySource = ordersBySourceRaw.map((item) => ({
  source: item._id,
  count: item.count,
}));

    res.json({
      totals: {
        totalVisitors,
        visitorsToday,
        ordersToday,
        averageTimeOnSiteSeconds,
      },
      visitorsPerDay,
      ordersPerWeek,
      topProducts,
      sourceTraffic,
      ordersBySource,
      referrerTraffic,
      
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
});



