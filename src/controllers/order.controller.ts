import {Request, Response} from "express";
import {OrderModel} from "../models/order.model";
import dotenv from 'dotenv';
import { Server, Server as SocketIOServer } from 'socket.io';
import http from 'http';
import {app} from '../server'; // Adjust the path if your Express app is in a different location
import { jwtVerify } from 'jose';
import PDFDocument from 'pdfkit';
import { getAdminSettings } from '../services/admin-settings.service';
import fs from 'fs';
import path from 'path';
// Load environment variables from .env file
dotenv.config();
//=====================================
// Helper function to get required env vars
//=====================================
function getRequiredEnv(name: string): string {
  const val = process.env[name];
  if (typeof val === 'string' && val.trim() !== '') return val;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Missing required env var: ${name}`);
  }
  return '';
}
//=====================================
// JWT secret and admin credentials
//=====================================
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
//=====================================
// WhatsApp notification
//=====================================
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

 //=====================================
 // Email notification
 //=====================================

async function sendEmailOrderNotification(order: any): Promise<void> {
  console.log('📧 Email notification function started');

  const enabled =
    (process.env.ENABLE_EMAIL_NOTIFICATIONS ?? '').toLowerCase() === 'true';

  if (!enabled) {
    console.log('Email notifications are disabled');
    return;
  }

  const apiKey = process.env.BREVO_API_KEY ?? '';
  const fromEmail = process.env.BREVO_FROM_EMAIL ?? '';
  const fromName = process.env.BREVO_FROM_NAME ?? 'VELORA';

  const adminSettings = await getAdminSettings();
  const to = adminSettings?.email;

  if (!apiKey || !fromEmail || !to) {
    console.log('Missing Brevo email configuration or admin email');
    return;
  }

  const subject =
    `New order: ${order?.customerName ?? 'Customer'} - ${order?.product ?? 'Product'}`;

  const text =
    `New order received\n\n` +
    `Order ID: ${order?._id ?? '-'}\n` +
    `Customer: ${order?.customerName ?? '-'}\n` +
    `Phone: ${order?.phone ?? '-'}\n` +
    `Address: ${order?.address ?? '-'}\n` +
    `Product: ${order?.product ?? '-'}\n` +
    `Size: ${order?.size ?? '-'}\n` +
    `Color: ${order?.color ?? '-'}\n` +
    `Quantity: ${order?.quantity ?? '-'}\n` +
    `Status: ${order?.status ?? '-'}\n`;

  try {
    console.log('Sending order notification to:', to);

    const response = await fetch(
      'https://api.brevo.com/v3/smtp/email',
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'api-key': apiKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: {
            name: fromName,
            email: fromEmail,
          },
          to: [{ email: to }],
          subject,
          textContent: text,
        }),
      }
    );

    if (!response.ok) {
      const errorBody = await response.text();

      throw new Error(
        `Brevo API error (${response.status}): ${errorBody}`
      );
    }

    const result = await response.json();

    console.log('Order notification sent successfully');
    console.log('Brevo message ID:', result.messageId);

  } catch (error) {
    console.error('ORDER EMAIL NOTIFICATION ERROR:', error);
    throw error;
  }
}


const httpServer = http.createServer(app);
//=====================================
// Socket.IO setup
//=====================================
function broadcastVisitorsCount(): void {
  const count = io.sockets.adapter.rooms.get('visitors')?.size ?? 0;
  io.to('admins').emit('visitors:count', { count });
}
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
  },
});
//=====================================
// Socket.IO connection handling
//=====================================
io.on('connection', (socket) => {
  console.log('New socket connection:', socket.id);
  const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';

  if (token.trim() !== '') {
    try {
      jwtVerify<any>(token, new TextEncoder().encode(JWT_SECRET)).then(({ payload }) => {
        if (payload?.sub === 'admin' && payload?.role === 'admin') {
          socket.join('admins');
          socket.data.role = 'admin';
          broadcastVisitorsCount();
          socket.on('disconnect', () => {
            // no-op; keep in case we add admin count later
          });
          return;
        }
        // fall through to visitor if not admin
        socket.join('visitors');
        socket.data.role = 'visitor';
        broadcastVisitorsCount();

        socket.on('disconnect', () => {
          broadcastVisitorsCount();
        });
      }).catch(() => {
        // fall through to visitor if verification fails
        socket.join('visitors');
        socket.data.role = 'visitor';
        broadcastVisitorsCount();

        socket.on('disconnect', () => {
          broadcastVisitorsCount();
        });
      });
      return;
    } catch {
      // fall through to visitor
    }
  }

  socket.join('visitors');
  socket.data.role = 'visitor';
  broadcastVisitorsCount();

  socket.on('disconnect', () => {
    broadcastVisitorsCount();
  });
});
//=====================================
// Order statistics
//=====================================

 const getOnlineOrdersStats = async (period = 'week') => {
  const testOrders = await OrderModel.find({})
  .limit(5)
  .lean();

console.log('TEST ORDERS:', testOrders);
  const periods = {
    today: 0,
    week: 6,
    month: 29,
    year: 11
  };

  const days = periods[period as keyof typeof periods] ?? periods.week;

  // بداية الفترة
  const rangeStart = new Date();
  rangeStart.setHours(0, 0, 0, 0);
  rangeStart.setDate(rangeStart.getDate() - days);

  // -------------------------
  // 1. Total Orders
  // -------------------------

 const totalOrders = await OrderModel.countDocuments({
  orderDate: { $gte: rangeStart }
});
console.log('totalOrders:', totalOrders);
  // -------------------------
  // 2. Statuses
  // -------------------------

  const statusStats = await OrderModel.aggregate([
    {
      $match: {
        orderDate: { $gte: rangeStart }
      }
    },
  
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 }
      }
    }
  ]);

  const statuses = {
    pending: 0,
    confirmed: 0,
    delivered: 0,
    cancelled: 0,
    completed: 0
  };

  for (const item of statusStats) {
    console.log('statusStats aggregation group:');
    if (item._id in statuses) {
      statuses[item._id as keyof typeof statuses] = Number(item.count);
    }
  }

  // -------------------------
  // 3. Revenue
  // -------------------------

  const revenueStats = await OrderModel.aggregate([
  {
    $match: {
      orderDate: { $gte: rangeStart },
      status: 'completed'                    // ✅ الحالات المكتملة فقط
    }
  },
  {
    $group: {
      _id: null,
      totalRevenue: {
        $sum: {
          $add: [
            { $multiply: ['$price', '$quantity'] },
            { $ifNull: ['$shippingPrice', 0] }   // ✅ احتساب الشحن إن وُجد
          ]
        }
      }
    }
  }
]);

const totalRevenue = revenueStats[0]?.totalRevenue ?? 0;
console.log('1 - totalRevenue:', totalRevenue);


// -------------------------
// 4. Orders over time
// -------------------------

console.log('2 - starting trendRows');

  const trendRows = await OrderModel.aggregate([
    {
      $match: {
       orderDate: { $gte: rangeStart }
      }
    },
    {
      $group: {
        _id: {
          $dateToString: {
            format: '%Y-%m-%d',
            date: '$orderDate'
          }
        },
        orders: {
          $sum: 1
        },
        revenue: {
          $sum: {
            $multiply: ['$price', '$quantity']
          }
        }
      }
    },
    {
      $sort: {
        _id: 1
      }
    }
  ]);
console.log('3 - trendRows finished:', trendRows);
console.log('4 - creating ordersOverTime');
  const labels = days === 0 ? 1 : days + 1;

  const ordersOverTime = Array.from(
    { length: labels },
    (_, index) => {
      const day = new Date(rangeStart);

      day.setDate(rangeStart.getDate() + index);

      const label = day.toISOString().slice(0, 10);

      const row = trendRows.find(
        (item) => item._id === label
      );

      return {
        label,
        local: 0,
        online: Number(row?.orders ?? 0),
        total: Number(row?.orders ?? 0)
      };
    }
  );

  const revenueOverTime = ordersOverTime.map((point) => {
    const row = trendRows.find(
      (item) => item._id === point.label
    );

    return {
      ...point,
      local: 0,
      online: Number(row?.revenue ?? 0),
      total: Number(row?.revenue ?? 0)
    };
  });
console.log('5 - ordersOverTime finished');
  // -------------------------
  // 5. Best Products
  // -------------------------
console.log('6 - starting products');
  const products = await OrderModel.aggregate([
    {
      $match: {
        orderDate: { $gte: rangeStart }
      }
    },
    {
      $group: {
        _id: '$product',
        orders: {
          $sum: '$quantity'
        },
        revenue: {
          $sum: {
            $multiply: ['$price', '$quantity']
          }
        }
      }
    },
    {
      $sort: {
        orders: -1
      }
    },
    {
      $limit: 10
    }
  ]);
console.log('7 - products finished:', products);
  const bestProducts = products.map((product) => ({
    name: product._id ?? 'Unknown product',
    orders: Number(product.orders),
    local: 0,
    online: Number(product.orders),
    revenue: Number(product.revenue),
    icon: '📦'
  }));
console.log('8 - bestProducts finished:', bestProducts);
  // -------------------------
  // 6. Recent Orders
  // -------------------------
console.log('9 - starting recent orders');
  const recent = await OrderModel.find({
   orderDate: { $gte: rangeStart }
  })
    .sort({
      orderDate: -1,
      _id: -1
    })
    .limit(10)
    .lean();
console.log('10 - recent orders finished:', recent);
  const recentOrders = recent.map((order) => ({
    id: order._id,
    customer: order.customerName,
    product: order.product,
    qty: Number(order.quantity),
    total: Number(order.price) * Number(order.quantity ?? 0),
    status: String(
      order.status ?? 'pending'
    ).replace(
      /^./,
      (letter) => letter.toUpperCase()
    ),
    date: order.orderDate,
    source: 'online'
  }));
console.log('11 - recentOrders mapped:', recentOrders);
  // -------------------------
  // Final result
  // -------------------------
console.log('12 - returning final result');
  return {
    totalOrders,
    totalRevenue,
    statuses,
    ordersOverTime,
    revenueOverTime,
    bestProducts,
    recentOrders
  };
};

//=====================================
// Controller for online orders stats
//=====================================
export const getOnlineOrdersStatsController = async (
  req: Request,
  res: Response
) => {
  try {
    const period = String(req.query.period || 'week');

    console.log('Stats controller period:', period);

    const stats = await getOnlineOrdersStats(period);

    console.log('Stats service returned');

    return res.json({
      success: true,
      data: stats
    });

  } catch (error) {
    console.error('Get online orders stats error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to get online orders stats'
    });
  }
};



//=====================================
// Order CRUD operations
//=====================================
export const getAllOrders = async (req: Request, res: Response) => {
  try {
    const orders = await OrderModel.find();
    res.json(orders);
  } catch (error) {
    res.status(500).json({
      message: 'Server error'
    });
  }
};

export const getOrderById = async (req: Request, res: Response) => {
  try {
    const order = await OrderModel.findById(req.params.id);             
    if (!order) {
      return res.status(404).json({
        message: 'Order not found'
      });
    }
    res.json(order);
  } catch (error) {
    res.status(500).json({
      message: 'Server error'
    });
  }
};


export const createOrder = async (req: Request, res: Response) => {
  console.log('Received new order:', req.body);

  try {
   const {
  customerName,
  phone,
  address,
  wilaya,
  municipality,
  shippingType,
  shippingPrice,
  product,
  size,
  color,
  quantity,
  price,
  status,
  source
} = req.body;

    const numericPrice = Number(price);
    const numericQuantity = Number(quantity);

    const numericShippingPrice = Number(shippingPrice);

if (
  !Number.isFinite(numericPrice) ||
  !Number.isFinite(numericQuantity) ||
  !Number.isFinite(numericShippingPrice) ||
  numericPrice < 0 ||
  numericQuantity <= 0 ||
  numericShippingPrice < 0
) {
      return res.status(400).json({
        message: 'Invalid price or quantity'
      });
    }

    const totalPrice =
      numericPrice * numericQuantity + numericShippingPrice;

    const order = new OrderModel({
      customerName,
      phone,
      address,
      wilaya,
      municipality,
      shippingType,
      shippingPrice: Number(shippingPrice),
      product,
      size,
      color,
      quantity: numericQuantity,
      price: numericPrice,
      totalPrice,
      status,
      source
    });

    await order.save();

    io.to('admins').emit('orders:new', { order });

    void sendWhatsAppOrderNotification(order)
      .catch((err) => console.log(err));

    void sendEmailOrderNotification(order)
      .catch((err) => console.log(err));

    res.json({
      message: 'Order saved',
      order
    });

  } catch (error) {
    console.error('Create order error:', error);

    res.status(500).json({
      message: 'Server error'
    });
  }
};


/* =========================================================
   PDF Invoice — Luxury Orange / Dark Design
   ========================================================= */

type InvoiceBranding = {
  name: string;
  tagline: string;
  phone: string;
  email: string;
  website: string;
  currency: string;
};

const PDF_COLORS = {
  orange: '#FF7A00',
  orangeDark: '#EA580C',
  dark: '#111827',
  darkSoft: '#1F2937',
  beige: '#FFF7ED',
  beigeBorder: '#F1E5D8',
  line: '#E5E7EB',
  muted: '#6B7280',
  white: '#FFFFFF',
  green: '#10B981',
  amber: '#F59E0B',
  violet: '#8B5CF6',
  red: '#EF4444',
};

function safeRequire(modulePath: string): any {
  try {
    // eslint-disable-next-line no-eval
    const req = eval('require');
    if (typeof req === 'function') return req(modulePath);
  } catch {
    // ignore
  }
  return null;
}

function cleanText(input: any): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[\uD800-\uDFFF]/g, '') // remove surrogate pairs / emoji
    .replace(/[\uFE0F\u2600-\u27BF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text: string, max: number): string {
  const t = cleanText(text);
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 3)) + '...';
}

function formatMoney(value: any, currency: string): string {
  const n = Number(value ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  return `${safe.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
}

function formatOrderDate(value: any): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-GB'); // DD/MM/YYYY
}

function statusText(status: any): string {
  const s = cleanText(status || 'pending');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function statusColor(status: any): string {
  const s = cleanText(status || 'pending').toLowerCase();
  if (s === 'completed') return PDF_COLORS.orange;
  if (s === 'pending') return PDF_COLORS.amber;
  if (s === 'confirmed') return PDF_COLORS.violet;
  if (s === 'delivered') return PDF_COLORS.green;
  if (s === 'cancelled') return PDF_COLORS.red;
  return PDF_COLORS.muted;
}

async function resolveInvoiceBranding(): Promise<InvoiceBranding> {
  const candidates: any[] = [];
  let adminSettings: any = null;

  try {
    adminSettings = await getAdminSettings();
    if (adminSettings) candidates.push(adminSettings);
  } catch {
    // ignore
  }

  const servicePaths = [
    '../services/settings.service',
    '../services/store-settings.service',
    '../services/admin-settings.service',
  ];

  const fnNames = [
    'getSettings',
    'getStoreSettings',
    'getAdminSettings',
    'getSettingsDocument',
    'getStoreSettingsDocument',
  ];

  for (const p of servicePaths) {
    const mod = safeRequire(p);
    if (!mod) continue;

    for (const fn of fnNames) {
      if (typeof mod[fn] === 'function') {
        try {
          const res = await mod[fn]();
          if (res) candidates.push(res?.data ?? res);
        } catch {
          // ignore
        }
      }
    }
  }

  const modelPaths = [
    '../models/settings.model',
    '../models/store-settings.model',
  ];

  for (const p of modelPaths) {
    const mod = safeRequire(p);
    const Model = mod?.SettingsModel || mod?.StoreSettingsModel || mod?.default;
    if (Model?.findOne) {
      try {
        const doc = await Model.findOne().lean();
        if (doc) candidates.push(doc);
      } catch {
        // ignore
      }
    }
  }

  let store: any = {};

  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    const obj = c.data ?? c;
    const candidate =
      obj.settings && typeof obj.settings === 'object' ? obj.settings : obj;

    if (
      candidate &&
      (candidate.storeName ||
        candidate.store_name ||
        candidate.brandName ||
        candidate.name)
    ) {
      store = candidate;
      break;
    }
  }

  const env = process.env;

  const rawName =
    store.storeName ||
    store.store_name ||
    store.brandName ||
    store.name ||
    env.STORE_NAME ||
    env.APP_NAME ||
    'VELORA';

  const name = cleanText(rawName) || 'VELORA';

  const tagline = cleanText(
    store.tagline ||
      store.slogan ||
      env.STORE_TAGLINE ||
      'Shop Smart . Live Better'
  );

  const phone = cleanText(
    store.phone ||
      store.phoneNumber ||
      env.STORE_PHONE ||
      ''
  );

  const email = cleanText(
    store.email ||
      store.adminEmail ||
      adminSettings?.email ||
      env.STORE_EMAIL ||
      ''
  );

  const website = cleanText(
    store.website ||
      store.siteUrl ||
      env.STORE_WEBSITE ||
      `www.${name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'velora'}.com`
  );

  const currency = cleanText(
    store.currency ||
      env.CURRENCY ||
      'DZD'
  ) || 'DZD';

  return { name, tagline, phone, email, website, currency };
}

function setupPdfFonts(doc: any): { regular: string; bold: string } {
  const fonts = { regular: 'Helvetica', bold: 'Helvetica-Bold' };

  const candidates = [
    { reg: process.env.PDF_FONT_REGULAR, bold: process.env.PDF_FONT_BOLD },
    {
      reg: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    },
    {
      reg: '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
      bold: '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    },
    {
      reg: path.join(process.cwd(), 'assets', 'fonts', 'DejaVuSans.ttf'),
      bold: path.join(process.cwd(), 'assets', 'fonts', 'DejaVuSans-Bold.ttf'),
    },
  ];

  for (const c of candidates) {
    if (c.reg && c.bold && fs.existsSync(c.reg) && fs.existsSync(c.bold)) {
      try {
        doc.registerFont('InvoiceRegular', c.reg);
        doc.registerFont('InvoiceBold', c.bold);
        fonts.regular = 'InvoiceRegular';
        fonts.bold = 'InvoiceBold';
        break;
      } catch {
        // ignore
      }
    }
  }

  (doc as any).__fonts = fonts;
  return fonts;
}

function pdfFont(doc: any, bold = false) {
  const f = (doc as any).__fonts || {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
  };
  doc.font(bold ? f.bold : f.regular);
  return doc;
}

/* =========================================================
   Drawing helpers
   ========================================================= */

function drawCornerWaves(doc: any, w: number, h: number) {
  doc.save();

  // Top right orange wave
  doc.fillColor(PDF_COLORS.orange);
  doc
    .moveTo(w * 0.58, 0)
    .lineTo(w, 0)
    .lineTo(w, 60)
    .bezierCurveTo(w * 0.86, 52, w * 0.72, 30, w * 0.58, 0)
    .fill();

  // Top right dark wave
  doc.fillColor(PDF_COLORS.dark);
  doc
    .moveTo(w * 0.72, 0)
    .lineTo(w, 0)
    .lineTo(w, 42)
    .bezierCurveTo(w * 0.90, 34, w * 0.80, 16, w * 0.72, 0)
    .fill();

  // Bottom orange wave
  doc.fillColor(PDF_COLORS.orange);
  doc
    .moveTo(0, h)
    .lineTo(0, h - 64)
    .bezierCurveTo(w * 0.20, h - 78, w * 0.45, h - 40, w, h - 70)
    .lineTo(w, h)
    .closePath()
    .fill();

  // Bottom dark wave
  doc.fillColor(PDF_COLORS.dark);
  doc
    .moveTo(0, h)
    .lineTo(w * 0.55, h)
    .bezierCurveTo(w * 0.35, h - 30, w * 0.18, h - 52, 0, h - 42)
    .closePath()
    .fill();

  doc.restore();
}

function drawBagLogo(doc: any, x: number, y: number, w: number, h: number) {
  doc.save();

  // Handle
  doc
    .lineWidth(4)
    .strokeColor(PDF_COLORS.orange)
    .moveTo(x + 16, y + 18)
    .bezierCurveTo(
      x + 16,
      y + 2,
      x + w - 16,
      y + 2,
      x + w - 16,
      y + 18
    )
    .stroke();

  // Bag body
  doc
    .roundedRect(x + 2, y + 16, w - 4, h - 18, 8)
    .fill(PDF_COLORS.orange);

  // Dark accent
  doc.fillColor(PDF_COLORS.dark);
  doc
    .moveTo(x + w * 0.55, y + 16)
    .lineTo(x + w - 2, y + 16)
    .lineTo(x + w - 2, y + h - 2)
    .lineTo(x + w * 0.62, y + h - 2)
    .bezierCurveTo(
      x + w * 0.70,
      y + h * 0.70,
      x + w * 0.78,
      y + h * 0.45,
      x + w * 0.55,
      y + 16
    )
    .closePath()
    .fill();

  // White shine
  doc
    .lineWidth(2)
    .strokeColor(PDF_COLORS.white)
    .moveTo(x + w * 0.22, y + 30)
    .bezierCurveTo(
      x + w * 0.35,
      y + 24,
      x + w * 0.50,
      y + 34,
      x + w * 0.58,
      y + 52
    )
    .stroke();

  doc.restore();
}

function drawInvoiceIcon(doc: any, x: number, y: number) {
  doc.save();

  doc.roundedRect(x, y, 34, 40, 5).fill(PDF_COLORS.white);

  doc
    .strokeColor(PDF_COLORS.orange)
    .lineWidth(2)
    .moveTo(x + 8, y + 12)
    .lineTo(x + 26, y + 12)
    .moveTo(x + 8, y + 19)
    .lineTo(x + 26, y + 19)
    .moveTo(x + 8, y + 26)
    .lineTo(x + 20, y + 26)
    .stroke();

  doc.restore();
}

function drawMetaIcon(doc: any, x: number, y: number, type: string) {
  doc.save();

  if (type === 'id') {
    doc.circle(x + 7, y + 7, 7).fill(PDF_COLORS.orange);
    pdfFont(doc, true)
      .fontSize(9)
      .fillColor(PDF_COLORS.white)
      .text('#', x, y + 3, { width: 14, align: 'center' });
  } else if (type === 'cal') {
    doc.roundedRect(x, y + 1, 14, 13, 2).fill(PDF_COLORS.orange);
    doc
      .strokeColor(PDF_COLORS.white)
      .lineWidth(1.2)
      .moveTo(x + 2, y + 6)
      .lineTo(x + 12, y + 6)
      .stroke();
  } else {
    doc.circle(x + 7, y + 7, 7).fill(PDF_COLORS.orange);
    doc
      .strokeColor(PDF_COLORS.white)
      .lineWidth(1.8)
      .moveTo(x + 4, y + 7)
      .lineTo(x + 6.5, y + 9.5)
      .lineTo(x + 11, y + 4.5)
      .stroke();
  }

  doc.restore();
}

function drawCustomerIcon(doc: any, x: number, y: number, index: number) {
  doc.save();
  doc.fillColor(PDF_COLORS.orange).strokeColor(PDF_COLORS.orange);

  if (index === 0) {
    // person
    doc.circle(x + 5, y + 3, 2.6).fill();
    doc
      .lineWidth(1.6)
      .moveTo(x + 1, y + 10)
      .bezierCurveTo(x + 1, y + 6, x + 9, y + 6, x + 9, y + 10)
      .stroke();
  } else if (index === 1) {
    // phone
    doc.roundedRect(x + 1, y, 8, 11, 2).stroke();
  } else if (index === 2) {
    // location pin
    doc.circle(x + 5, y + 4, 3).fill();
    doc
      .moveTo(x + 5, y + 11)
      .lineTo(x + 2.5, y + 5.5)
      .lineTo(x + 7.5, y + 5.5)
      .closePath()
      .fill();
  } else if (index === 3) {
    // map
    doc
      .lineWidth(1.4)
      .moveTo(x + 1, y + 2)
      .lineTo(x + 4, y + 1)
      .lineTo(x + 7, y + 2)
      .lineTo(x + 10, y + 1)
      .lineTo(x + 10, y + 9)
      .lineTo(x + 7, y + 10)
      .lineTo(x + 4, y + 9)
      .lineTo(x + 1, y + 10)
      .closePath()
      .stroke();
  } else {
    // building
    doc.roundedRect(x + 1, y + 1, 9, 10, 1).stroke();
    doc.circle(x + 4, y + 4, 1).fill();
    doc.circle(x + 7, y + 4, 1).fill();
    doc.circle(x + 4, y + 7, 1).fill();
    doc.circle(x + 7, y + 7, 1).fill();
  }

  doc.restore();
}

function drawBagWatermark(doc: any, x: number, y: number) {
  doc.save();
  doc.opacity(0.08);
  doc.fillColor(PDF_COLORS.orange);

  doc
    .roundedRect(x, y + 14, 70, 82, 14)
    .fill();

  doc
    .lineWidth(8)
    .strokeColor(PDF_COLORS.orange)
    .moveTo(x + 18, y + 18)
    .bezierCurveTo(x + 18, y - 10, x + 52, y - 10, x + 52, y + 18)
    .stroke();

  doc.restore();
}

function drawProductPlaceholder(
  doc: any,
  x: number,
  y: number,
  w: number,
  h: number
) {
  doc.save();

  doc
    .roundedRect(x, y, w, h, 6)
    .fill('#F9FAFB')
    .strokeColor(PDF_COLORS.line)
    .lineWidth(1)
    .stroke();

  // mini bag
  doc
    .lineWidth(1.5)
    .strokeColor(PDF_COLORS.orange)
    .moveTo(x + w * 0.32, y + h * 0.42)
    .bezierCurveTo(
      x + w * 0.32,
      y + h * 0.18,
      x + w * 0.68,
      y + h * 0.18,
      x + w * 0.68,
      y + h * 0.42
    )
    .stroke();

  doc
    .roundedRect(x + w * 0.26, y + h * 0.38, w * 0.48, h * 0.42, 4)
    .fill(PDF_COLORS.orange);

  doc.restore();
}

function drawProductTable(
  doc: any,
  order: any,
  left: number,
  tableY: number,
  contentW: number,
  branding: InvoiceBranding
) {
  const cols = [
    { label: '#', w: 26, align: 'center' },
    { label: 'Product', w: 190, align: 'center' },
    { label: 'Size', w: 48, align: 'center' },
    { label: 'Color', w: 62, align: 'center' },
    { label: 'Quantity', w: 52, align: 'center' },
    { label: 'Unit Price', w: 72, align: 'center' },
    { label: 'Total', w: 73, align: 'center' },
  ];

  const headerH = 32;
  const rowH = 70;

  // Header
  doc
    .roundedRect(left, tableY, contentW, headerH, 6)
    .fill(PDF_COLORS.darkSoft);
  doc.rect(left, tableY + headerH / 2, contentW, headerH / 2).fill(PDF_COLORS.darkSoft);

  let x = left;
  for (const col of cols) {
    pdfFont(doc, true)
      .fontSize(8.5)
      .fillColor(PDF_COLORS.white)
      .text(col.label, x, tableY + 10, {
        width: col.w,
        align: 'center',
      });
    x += col.w;
  }

  // Row
  const rowY = tableY + headerH;
  doc.rect(left, rowY, contentW, rowH).fill(PDF_COLORS.white);
  doc
    .rect(left, rowY, contentW, rowH)
    .strokeColor(PDF_COLORS.line)
    .lineWidth(1)
    .stroke();

  // Vertical separators
  let vx = left;
  for (let i = 0; i < cols.length - 1; i++) {
    vx += cols[i].w;
    doc
      .moveTo(vx, rowY)
      .lineTo(vx, rowY + rowH)
      .strokeColor('#F3F4F6')
      .lineWidth(0.7)
      .stroke();
  }

  const unit = Number(order.price ?? 0) || 0;
  const qty = Number(order.quantity ?? 0) || 0;
  const rowTotal = unit * qty;

  // # cell
  let cx = left;
  pdfFont(doc, true)
    .fontSize(10)
    .fillColor(PDF_COLORS.dark)
    .text('1', cx, rowY + 27, { width: cols[0].w, align: 'center' });
  cx += cols[0].w;

  // Product cell
  const thumbSize = 42;
  drawProductPlaceholder(doc, cx + 6, rowY + 14, thumbSize, thumbSize);

  pdfFont(doc, false)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text(truncate(order.product || '-', 48), cx + 54, rowY + 16, {
      width: cols[1].w - 58,
      height: 42,
      ellipsis: true,
      lineGap: 1,
    });
  cx += cols[1].w;

  // Size
  pdfFont(doc, false)
    .fontSize(9)
    .fillColor(PDF_COLORS.dark)
    .text(cleanText(order.size || '-'), cx, rowY + 27, {
      width: cols[2].w,
      align: 'center',
    });
  cx += cols[2].w;

  // Color
  const colorName = cleanText(order.color || '-');
  if (colorName && colorName !== '-') {
    doc.circle(cx + 12, rowY + 31, 3).fill(PDF_COLORS.dark);
    pdfFont(doc, false)
      .fontSize(8.5)
      .fillColor(PDF_COLORS.dark)
      .text(truncate(colorName, 10), cx + 20, rowY + 27, {
        width: cols[3].w - 22,
        align: 'left',
      });
  } else {
    pdfFont(doc, false)
      .fontSize(9)
      .fillColor(PDF_COLORS.muted)
      .text('-', cx, rowY + 27, {
        width: cols[3].w,
        align: 'center',
      });
  }
  cx += cols[3].w;

  // Quantity
  pdfFont(doc, true)
    .fontSize(10)
    .fillColor(PDF_COLORS.dark)
    .text(String(qty || '-'), cx, rowY + 27, {
      width: cols[4].w,
      align: 'center',
    });
  cx += cols[4].w;

  // Unit price
  pdfFont(doc, false)
    .fontSize(8.2)
    .fillColor(PDF_COLORS.dark)
    .text(formatMoney(unit, branding.currency), cx, rowY + 27, {
      width: cols[5].w,
      align: 'center',
    });
  cx += cols[5].w;

  // Total
  pdfFont(doc, true)
    .fontSize(8.8)
    .fillColor(PDF_COLORS.dark)
    .text(formatMoney(rowTotal, branding.currency), cx, rowY + 27, {
      width: cols[6].w,
      align: 'center',
    });
}

function drawTruckIcon(doc: any, x: number, y: number, color: string) {
  doc.save();
  doc.fillColor(color).strokeColor(color);

  doc.roundedRect(x, y + 4, 18, 10, 2).fill();
  doc.roundedRect(x + 14, y + 7, 8, 7, 1).fill();

  doc.circle(x + 6, y + 16, 2).fill();
  doc.circle(x + 18, y + 16, 2).fill();

  doc.restore();
}

function drawCalculatorIcon(
  doc: any,
  x: number,
  y: number,
  color: string
) {
  doc.save();
  doc.strokeColor(color).fillColor(color);

  doc.roundedRect(x, y, 16, 20, 3).stroke();
  doc.rect(x + 3, y + 3, 10, 4).fill();

  doc.circle(x + 5, y + 12, 1).fill();
  doc.circle(x + 11, y + 12, 1).fill();
  doc.circle(x + 5, y + 16, 1).fill();
  doc.circle(x + 11, y + 16, 1).fill();

  doc.restore();
}

function drawHeartLine(doc: any, x: number, y: number, color: string) {
  doc.save();
  doc.strokeColor(color).lineWidth(2);

  doc
    .moveTo(x, y + 8)
    .bezierCurveTo(x - 8, y - 2, x - 16, y + 6, x, y + 20)
    .bezierCurveTo(x + 16, y + 6, x + 8, y - 2, x, y + 8)
    .stroke();

  doc
    .moveTo(x - 28, y + 22)
    .bezierCurveTo(x - 8, y + 30, x + 10, y + 14, x + 40, y + 22)
    .stroke();

  doc.restore();
}

function drawPseudoQR(
  doc: any,
  x: number,
  y: number,
  size: number,
  seedStr: string
) {
  const modules = 21;
  const cell = size / modules;

  doc.save();
  doc.rect(x, y, size, size).fill(PDF_COLORS.white);

  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const inBox = (r: number, c: number, r0: number, c0: number) =>
    r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7;

  const isFinder = (r: number, c: number) =>
    inBox(r, c, 0, 0) ||
    inBox(r, c, 0, modules - 7) ||
    inBox(r, c, modules - 7, 0);

  const drawFinder = (r0: number, c0: number) => {
    doc
      .rect(x + c0 * cell, y + r0 * cell, 7 * cell, 7 * cell)
      .fill(PDF_COLORS.dark);
    doc
      .rect(x + (c0 + 1) * cell, y + (r0 + 1) * cell, 5 * cell, 5 * cell)
      .fill(PDF_COLORS.white);
    doc
      .rect(x + (c0 + 2) * cell, y + (r0 + 2) * cell, 3 * cell, 3 * cell)
      .fill(PDF_COLORS.dark);
  };

  drawFinder(0, 0);
  drawFinder(0, modules - 7);
  drawFinder(modules - 7, 0);

  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (isFinder(r, c)) continue;
      if (rand() > 0.55) {
        doc
          .rect(x + c * cell, y + r * cell, cell, cell)
          .fill(PDF_COLORS.dark);
      }
    }
  }

  doc.restore();
}

function drawGlobeIcon(doc: any, x: number, y: number, color: string) {
  doc.save();
  doc.strokeColor(color).lineWidth(1.4);
  doc.circle(x + 6, y + 6, 6).stroke();
  doc.moveTo(x, y + 6).lineTo(x + 12, y + 6).stroke();
  doc
    .moveTo(x + 6, y)
    .bezierCurveTo(x + 2, y + 4, x + 2, y + 8, x + 6, y + 12)
    .stroke();
  doc.restore();
}

function drawPhoneIcon(doc: any, x: number, y: number, color: string) {
  doc.save();
  doc.strokeColor(color).lineWidth(1.6);
  doc
    .moveTo(x + 2, y + 1)
    .bezierCurveTo(x + 2, y + 7, x + 5, y + 11, x + 10, y + 12)
    .stroke();
  doc
    .moveTo(x + 2, y + 1)
    .lineTo(x + 5, y + 1)
    .lineTo(x + 5, y + 4)
    .lineTo(x + 3, y + 4)
    .stroke();
  doc.restore();
}

function drawMailIcon(doc: any, x: number, y: number, color: string) {
  doc.save();
  doc.strokeColor(color).lineWidth(1.4);
  doc.roundedRect(x, y + 1, 13, 10, 2).stroke();
  doc
    .moveTo(x + 1, y + 3)
    .lineTo(x + 6.5, y + 7)
    .lineTo(x + 12, y + 3)
    .stroke();
  doc.restore();
}

/* =========================================================
   Main invoice page
   ========================================================= */

function drawInvoicePage(
  doc: any,
  order: any,
  branding: InvoiceBranding
) {
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const left = 36;
  const right = pageW - 36;
  const contentW = right - left;

  // White background
  doc.rect(0, 0, pageW, pageH).fill(PDF_COLORS.white);

  // Decorative waves
  drawCornerWaves(doc, pageW, pageH);

  /* ---------- Header ---------- */
 drawBagLogo(doc, left, 40, 54, 58);

pdfFont(doc, true)
  .fontSize(28)
  .fillColor(PDF_COLORS.dark)
  .text(
    'VELORA',
    left + 68,
    40,
    { width: 270, lineBreak: false }
  );
  pdfFont(doc, false)
    .fontSize(11)
    .fillColor(PDF_COLORS.dark)
    .text(
      truncate(cleanText(branding.tagline), 34),
      left + 68,
      78,
      { width: 270, lineBreak: false }
    );

  pdfFont(doc, true)
    .fontSize(11)
    .fillColor(PDF_COLORS.dark)
    .text('Fashion • Quality • Style', 360, 78, {
      width: 199,
      align: 'right',
      lineBreak: false,
    });

  doc
    .moveTo(right - 150, 100)
    .lineTo(right, 100)
    .lineWidth(2)
    .strokeColor(PDF_COLORS.orange)
    .stroke();

  doc
    .moveTo(left, 118)
    .lineTo(right, 118)
    .lineWidth(2)
    .strokeColor(PDF_COLORS.orange)
    .stroke();

  /* ---------- Order Invoice box ---------- */
  const invoiceY = 132;

  doc.roundedRect(left, invoiceY, 250, 74, 12).fill(PDF_COLORS.orange);

  drawInvoiceIcon(doc, left + 16, invoiceY + 14);

  pdfFont(doc, true)
    .fontSize(20)
    .fillColor(PDF_COLORS.white)
    .text('ORDER INVOICE', left + 54, invoiceY + 14, {
      width: 185,
      lineBreak: false,
    });

  pdfFont(doc, false)
    .fontSize(10.5)
    .fillColor(PDF_COLORS.white)
    .text('Thank you for your order!', left + 54, invoiceY + 44, {
      width: 185,
      lineBreak: false,
    });

  /* ---------- Order Meta box ---------- */
  const metaX = 300;
  const metaY = invoiceY;
  const metaW = right - metaX;
  const metaH = 74;

  doc
    .roundedRect(metaX, metaY, metaW, metaH, 12)
    .fill(PDF_COLORS.beige)
    .strokeColor(PDF_COLORS.beigeBorder)
    .lineWidth(1)
    .stroke();

  // Row 1: Order ID
  drawMetaIcon(doc, metaX + 12, metaY + 10, 'id');

  pdfFont(doc, true)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text('Order ID:', metaX + 32, metaY + 13, { lineBreak: false });

  pdfFont(doc, false)
    .fontSize(7.5)
    .fillColor(PDF_COLORS.dark)
    .text(`#${cleanText(order._id)}`, metaX + 96, metaY + 13, {
      width: metaW - 106,
      lineBreak: false,
      ellipsis: true,
    });

  // Row 2: Order Date
  drawMetaIcon(doc, metaX + 12, metaY + 31, 'cal');

  pdfFont(doc, true)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text('Order Date:', metaX + 32, metaY + 34, { lineBreak: false });

  pdfFont(doc, false)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text(formatOrderDate(order.orderDate), metaX + 96, metaY + 34, {
      width: metaW - 106,
      lineBreak: false,
    });

  // Row 3: Status
  drawMetaIcon(doc, metaX + 12, metaY + 52, 'check');

  pdfFont(doc, true)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text('Status:', metaX + 32, metaY + 55, { lineBreak: false });

  const pillW = 88;
  const pillH = 18;
  const pillX = metaX + 96;
  const pillY = metaY + 51;

  doc
    .roundedRect(pillX, pillY, pillW, pillH, 9)
    .fill(statusColor(order.status));

  pdfFont(doc, true)
    .fontSize(8)
    .fillColor(PDF_COLORS.white)
    .text(statusText(order.status), pillX, pillY + 5, {
      width: pillW,
      align: 'center',
      lineBreak: false,
    });

  /* ---------- Customer Information ---------- */
  const custY = 222;
  const custW = 340;
  const custH = 160;

  doc
    .roundedRect(left, custY, custW, custH, 12)
    .fill(PDF_COLORS.beige)
    .strokeColor(PDF_COLORS.beigeBorder)
    .lineWidth(1)
    .stroke();

  drawCustomerIcon(doc, left + 14, custY + 14, 0);

  pdfFont(doc, true)
    .fontSize(14)
    .fillColor(PDF_COLORS.dark)
    .text('Customer Information', left + 34, custY + 14, {
      lineBreak: false,
    });

  const customerRows = [
    ['Name:', cleanText(order.customerName)],
    ['Phone:', cleanText(order.phone)],
    ['Address:', cleanText(order.address)],
    ['Wilaya:', cleanText(order.wilaya)],
    ['Municipality:', cleanText(order.municipality)],
  ];

  customerRows.forEach((row, index) => {
    const y = custY + 46 + index * 21;

    drawCustomerIcon(doc, left + 16, y + 1, index);

    pdfFont(doc, true)
      .fontSize(8.5)
      .fillColor(PDF_COLORS.dark)
      .text(row[0], left + 34, y, {
        width: 70,
        lineBreak: false,
      });

    pdfFont(doc, false)
      .fontSize(8.5)
      .fillColor(PDF_COLORS.dark)
      .text(truncate(row[1] || '-', 46), left + 108, y, {
        width: custW - 120,
        lineBreak: false,
      });
  });

  /* ---------- Right Tagline ---------- */
  drawBagWatermark(doc, 470, 238);

  pdfFont(doc, false)
    .fontSize(20)
    .fillColor(PDF_COLORS.dark)
    .text('Your Style', 378, 260, {
      width: 172,
      align: 'center',
      lineBreak: false,
    });

  pdfFont(doc, false)
    .fontSize(20)
    .fillColor(PDF_COLORS.dark)
    .text('Our Priority', 378, 286, {
      width: 172,
      align: 'center',
      lineBreak: false,
    });

  doc
    .moveTo(410, 318)
    .bezierCurveTo(440, 332, 485, 310, 530, 322)
    .lineWidth(2)
    .strokeColor(PDF_COLORS.orange)
    .stroke();

  /* ---------- Product Table ---------- */
  drawProductTable(doc, order, left, 396, contentW, branding);

  /* ---------- Totals ---------- */
  const shipping = Number(order.shippingPrice ?? 0) || 0;
  const unit = Number(order.price ?? 0) || 0;
  const qty = Number(order.quantity ?? 0) || 0;

  const computedTotal = unit * qty + shipping;
  const total =
    Number.isFinite(Number(order.totalPrice)) && Number(order.totalPrice) > 0
      ? Number(order.totalPrice)
      : computedTotal;

  const sumX = 330;
  const sumW = right - sumX;

  // Shipping box
  const shipY = 540;

  doc
    .roundedRect(sumX, shipY, sumW, 34, 8)
    .fill(PDF_COLORS.beige)
    .strokeColor(PDF_COLORS.beigeBorder)
    .lineWidth(1)
    .stroke();

  drawTruckIcon(doc, sumX + 12, shipY + 9, PDF_COLORS.orange);

  pdfFont(doc, true)
    .fontSize(9.5)
    .fillColor(PDF_COLORS.dark)
    .text('Shipping Cost:', sumX + 38, shipY + 11, {
      lineBreak: false,
    });

  pdfFont(doc, true)
    .fontSize(9.5)
    .fillColor(PDF_COLORS.dark)
    .text(formatMoney(shipping, branding.currency), sumX + sumW - 66, shipY + 11, {
      width: 56,
      align: 'right',
      lineBreak: false,
    });

  // Total box
  const totalY = shipY + 46;

  doc.roundedRect(sumX, totalY, sumW, 44, 10).fill(PDF_COLORS.orange);

  drawCalculatorIcon(doc, sumX + 12, totalY + 12, PDF_COLORS.white);

  pdfFont(doc, true)
    .fontSize(12)
    .fillColor(PDF_COLORS.white)
    .text('Total Amount:', sumX + 38, totalY + 14, {
      lineBreak: false,
    });

  pdfFont(doc, true)
    .fontSize(15)
    .fillColor(PDF_COLORS.white)
    .text(formatMoney(total, branding.currency), sumX + sumW - 108, totalY + 13, {
      width: 98,
      align: 'right',
      lineBreak: false,
    });

  /* ---------- Thank you ---------- */
  const thanksY = 656;

  pdfFont(doc, false)
    .fontSize(18)
    .fillColor(PDF_COLORS.dark)
    .text(
      `Thank you for choosing VELORA!`,
      left,
      thanksY,
      {
        width: 340,
        lineBreak: true,
      }
    );

  pdfFont(doc, false)
    .fontSize(10.5)
    .fillColor(PDF_COLORS.dark)
    .text('We look forward to serving you again.', left + 8, thanksY + 40, {
      width: 300,
      lineBreak: true,
    });

  drawHeartLine(doc, left + 260, thanksY + 26, PDF_COLORS.orange);

  /* ---------- QR ---------- */
  drawPseudoQR(doc, 476, 640, 84, String(order._id));

  pdfFont(doc, true)
    .fontSize(8.5)
    .fillColor(PDF_COLORS.dark)
    .text('Visit Our Store', 476, 730, {
      width: 84,
      align: 'center',
      lineBreak: false,
    });

  /* ---------- Contact row ---------- */
  const contactY = 752;

  drawGlobeIcon(doc, left, contactY + 2, PDF_COLORS.orange);
  pdfFont(doc, false)
    .fontSize(9.5)
    .fillColor(PDF_COLORS.dark)
    .text(cleanText(branding.website || '-'), left + 18, contactY, {
      width: 150,
      lineBreak: false,
    });

  
  drawMailIcon(doc, left + 340, contactY + 2, PDF_COLORS.orange);
  pdfFont(doc, false)
    .fontSize(9.5)
    .fillColor(PDF_COLORS.dark)
    .text(cleanText(branding.email || '-'), left + 358, contactY, {
      width: 160,
      lineBreak: false,
    });
}

/* =========================================================
   Controller
   ========================================================= */

export const createOrderPdf = async (req: Request, res: Response) => {
  try {
    const order = await OrderModel.findById(req.params.id).lean();
    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }

    const branding = await resolveInvoiceBranding();

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="order_${order._id}.pdf"`
    );

    const doc = new (PDFDocument as any)({
      size: 'A4',
      margin: 0,
      autoFirstPage: true,
      info: {
        Title: `Invoice ${order._id}`,
        Author: branding.name,
      },
    });

    setupPdfFonts(doc);

    doc.pipe(res);

    drawInvoicePage(doc, order, branding);

    doc.end();
  } catch (error) {
    console.error('Create order PDF error:', error);

    if (!res.headersSent) {
      res.status(500).json({ message: 'Server error' });
    }
  }
};

    

export const updateOrder = async (req: Request, res: Response) => {
  try {
    const order = await OrderModel.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        message: 'Order not found',
      });
    }
    console.log('Order before update:', {
  wilaya: order.wilaya,
  municipality: order.municipality,
  shippingType: order.shippingType,
});

console.log('Request body:', req.body);

    const allowedFields = [
      'customerName',
      'phone',
      'address',
      'wilaya',
      'municipality',
      'shippingType',
      'product',
      'size',
      'color',
      'notes',
      'status',
      'source',
    ];

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        order.set(field, req.body[field]);
      }
    }

    if (req.body.price !== undefined) {
      order.price = Number(req.body.price);
    }

    if (req.body.quantity !== undefined) {
      order.quantity = Number(req.body.quantity);
    }

    if (req.body.shippingPrice !== undefined) {
      order.shippingPrice = Number(req.body.shippingPrice);
    }

    const numericPrice = Number(order.price);
const numericQuantity = Number(order.quantity);
const numericShippingPrice = Number(order.shippingPrice);

if (
  !Number.isFinite(numericPrice) ||
  !Number.isFinite(numericQuantity) ||
  !Number.isFinite(numericShippingPrice) ||
  numericPrice < 0 ||
  numericQuantity <= 0 ||
  numericShippingPrice < 0
) {
  return res.status(400).json({
    message: 'Invalid price, quantity, or shipping price',
  });
}

order.totalPrice =
  numericPrice * numericQuantity + numericShippingPrice;

    await order.save();

    res.json(order);
  } catch (error) {
    console.error('Update order error:', error);

    res.status(500).json({
      message: 'Failed to update order',
    });
  }
};

export const deleteOrder = async (req: Request, res: Response) => {
  try {
    const order = await OrderModel.findByIdAndDelete(req.params.id);
    if (!order) {
      return res.status(404).json({
        message: 'Order not found'
      });
    }
    res.json({
      message: 'Order deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      message: 'Server error'
    });
  }
};

