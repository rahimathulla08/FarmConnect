require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

if (process.env.ALLOW_DEMO_SEED !== 'true') {
    console.error('Set ALLOW_DEMO_SEED=true to seed demo data (testing only!)');
    process.exit(1);
}

const ssl =
    process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false;

const sq = (a, b, s) => ({
    type: 'Polygon',
    coordinates: [
        [
            [a, b],
            [a + s, b],
            [a + s, b + s],
            [a, b + s],
            [a, b],
        ],
    ],
});

(async () => {
    const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl });

    const up = async (n, e, pw, r, d) =>
        (
            await p.query(
                `INSERT INTO users(name,username,email,phone,password_hash,role,assigned_district)
         VALUES($1,$2,$2,'9000000000',$3,$4,$5)
         ON CONFLICT(email) DO UPDATE SET name=$1,password_hash=$3,role=$4,assigned_district=$5,is_active=true
         RETURNING id`,
                [n, e, await bcrypt.hash(pw, 10), r, d]
            )
        ).rows[0].id;

    await up('Admin', 'admin@farmconnect.com', 'FarmAdmin@123', 'admin', null);
    const rid = await up(
        'Ravi Kumar',
        'ravi@farmconnect.com',
        'FarmOfficer@123',
        'field_officer',
        'Medchal'
    );

    const f = await p.query(
        `INSERT INTO farmers(farmer_code,name,father_name,phone,address,village,district,state,field_officer_id)
     VALUES('FC-DEMO-1','Suresh Reddy','Ramesh Reddy','9876543210','Kompally','Kompally','Medchal','Telangana',$1)
     ON CONFLICT(farmer_code) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
        [rid]
    );

    if (!(await p.query('SELECT 1 FROM plots WHERE farmer_id=$1', [f.rows[0].id])).rowCount) {
        await p.query(
            'INSERT INTO plots(farmer_id,survey_number,area_acres,boundary_geojson) VALUES($1,$2,$3,$4),($1,$5,$6,$7)',
            [
                f.rows[0].id,
                '123/1',
                1.5,
                sq(78.45, 17.45, 0.001),
                '124/2',
                1.0,
                sq(78.452, 17.452, 0.001),
            ]
        );
    }

    console.log('Demo seeded');
    await p.end();
})().catch((e) => {
    console.error(e);
    process.exit(1);
});