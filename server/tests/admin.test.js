const request = require('supertest');
const app = require('../src/app');
const db = require('../src/config/db');

// Mock middlewares to bypass auth for these tests
jest.mock('../src/middlewares/authMiddleware', () => ({
    authMiddleware: (req, res, next) => {
        req.user = { id: 1, role: 'admin' };
        next();
    },
    optionalAuth: (req, res, next) => next()
}));

jest.mock('../src/middlewares/roleMiddleware', () => ({
    isAdmin: (req, res, next) => next()
}));

// Mock db
jest.mock('../src/config/db', () => ({
    query: jest.fn()
}));

// Mock multer to avoid writing to disk, while still parsing the multipart
// body for real so req.body/req.file are populated as they would be in prod
jest.mock('../src/config/multer', () => {
    const multer = require('multer');
    const memoryUpload = multer({ storage: multer.memoryStorage() });
    return {
        upload: {
            single: (fieldName) => memoryUpload.single(fieldName)
        },
        getFileUrl: (filename, subDir = 'general') => `/uploads/${subDir}/${filename}`
    };
});

// Mock face-api (FaceMatcher) because addCriminal uses it
jest.mock('../src/utils/faceMatcher', () => ({
    getFaceDescriptor: jest.fn().mockResolvedValue(new Float32Array(128).fill(0.1))
}));

describe('Admin Endpoints', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('GET /api/admin/criminals', () => {
        it('should return a list of criminals', async () => {
            // Mock select query (CriminalRecord.findAll, called first)
            db.query.mockResolvedValueOnce([{
                id: 1,
                person_name: 'John Doe',
                crime_type: 'Theft',
                risk_level: 'LOW'
            }]);
            // Mock count query (CriminalRecord.count, called second)
            db.query.mockResolvedValueOnce([{ total: 1 }]);

            const res = await request(app).get('/api/admin/criminals');

            expect(res.statusCode).toEqual(200);
            expect(res.body.success).toBe(true);
            expect(res.body.data.length).toBe(1);
            expect(res.body.data[0].person_name).toBe('John Doe');
        });
    });

    describe('POST /api/admin/criminal', () => {
        it('should add a criminal record', async () => {
            // Mock insert person
            db.query.mockResolvedValueOnce({ insertId: 10 });
            // Mock insert criminal record
            db.query.mockResolvedValueOnce({ insertId: 20 });

            const res = await request(app)
                .post('/api/admin/criminal')
                .field('name', 'Bad Guy')
                .field('crime_type', 'Robbery')
                .field('risk_level', 'HIGH')
                .attach('image', Buffer.from('fakeimage'), 'test.jpg');

            expect(res.statusCode).toEqual(201);
            expect(res.body.success).toBe(true);
            expect(res.body.message).toContain('Criminal record added');
        });
    });
});
