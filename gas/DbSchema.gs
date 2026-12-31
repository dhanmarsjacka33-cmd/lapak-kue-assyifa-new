// Generated from contracts/db-schema-v1.json. Do not edit columns manually.
const DB_SCHEMA = {
  "version": "1.2.5",
  "source": "Blueprint_Database_Lapak_Kue_Pagi_v1.xlsx",
  "tables": [
    {
      "name": "AppSettings",
      "columns": [
        {
          "name": "setting_key",
          "type": "TEXT",
          "required": true,
          "definition": "Nama pengaturan unik."
        },
        {
          "name": "setting_value",
          "type": "TEXT/JSON",
          "required": true,
          "definition": "Nilai pengaturan; parsing dan validasi di GAS."
        },
        {
          "name": "updated_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu perubahan."
        },
        {
          "name": "updated_by",
          "type": "ID",
          "required": true,
          "definition": "User yang mengubah."
        }
      ]
    },
    {
      "name": "Outlets",
      "columns": [
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "ID unik outlet."
        },
        {
          "name": "outlet_code",
          "type": "TEXT",
          "required": true,
          "definition": "Kode pendek unik, mis. LPK-01."
        },
        {
          "name": "outlet_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama lapak."
        },
        {
          "name": "address",
          "type": "TEXT",
          "required": false,
          "definition": "Alamat."
        },
        {
          "name": "timezone",
          "type": "TEXT",
          "required": true,
          "definition": "Default Asia/Jakarta."
        },
        {
          "name": "wallet_account_id",
          "type": "ID",
          "required": true,
          "definition": "Akun uang tipe OUTLET_WALLET."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Outlet aktif/tidak."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp pembuatan."
        }
      ]
    },
    {
      "name": "Users",
      "columns": [
        {
          "name": "user_id",
          "type": "ID",
          "required": true,
          "definition": "ID akun."
        },
        {
          "name": "login_identifier",
          "type": "TEXT",
          "required": true,
          "definition": "Email/username; unik setelah normalisasi."
        },
        {
          "name": "display_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama tampilan."
        },
        {
          "name": "role",
          "type": "ENUM",
          "required": true,
          "definition": "ADMIN atau EMPLOYEE."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": false,
          "definition": "Terisi untuk akun karyawan."
        },
        {
          "name": "auth_provider",
          "type": "ENUM",
          "required": true,
          "definition": "Mis. PASSWORD atau GOOGLE; detail implementasi dipilih saat desain auth."
        },
        {
          "name": "password_hash",
          "type": "TEXT",
          "required": false,
          "definition": "Hash kuat + salt bila provider PASSWORD; bukan plaintext."
        },
        {
          "name": "password_salt",
          "type": "TEXT",
          "required": false,
          "definition": "Salt unik bila provider PASSWORD."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Akun aktif/tidak."
        },
        {
          "name": "last_login_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Login terakhir."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp pembuatan."
        }
      ]
    },
    {
      "name": "Employees",
      "columns": [
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "ID profil karyawan."
        },
        {
          "name": "employee_code",
          "type": "TEXT",
          "required": true,
          "definition": "Kode unik karyawan."
        },
        {
          "name": "full_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama lengkap."
        },
        {
          "name": "phone",
          "type": "TEXT",
          "required": false,
          "definition": "Nomor kontak."
        },
        {
          "name": "employment_status",
          "type": "ENUM",
          "required": true,
          "definition": "ACTIVE atau INACTIVE."
        },
        {
          "name": "start_date",
          "type": "DATE",
          "required": false,
          "definition": "Tanggal mulai."
        },
        {
          "name": "end_date",
          "type": "DATE",
          "required": false,
          "definition": "Tanggal selesai/nonaktif."
        },
        {
          "name": "notes",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan admin."
        }
      ]
    },
    {
      "name": "EmployeeOutletAccess",
      "columns": [
        {
          "name": "access_id",
          "type": "ID",
          "required": true,
          "definition": "ID penugasan."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "FK Employees."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "valid_from",
          "type": "DATE",
          "required": true,
          "definition": "Awal penugasan."
        },
        {
          "name": "valid_to",
          "type": "DATE",
          "required": false,
          "definition": "Akhir penugasan; kosong berarti masih berlaku."
        },
        {
          "name": "is_primary",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Outlet utama."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Penugasan aktif."
        }
      ]
    },
    {
      "name": "EmployeeCompensationTerms",
      "columns": [
        {
          "name": "compensation_id",
          "type": "ID",
          "required": true,
          "definition": "ID tarif."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "FK Employees."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets; tarif boleh berbeda per outlet."
        },
        {
          "name": "full_day_rate",
          "type": "DECIMAL",
          "required": true,
          "definition": "Tarif gaji harian penuh."
        },
        {
          "name": "half_day_rate",
          "type": "DECIMAL",
          "required": true,
          "definition": "Tarif setengah hari."
        },
        {
          "name": "valid_from",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal berlaku."
        },
        {
          "name": "valid_to",
          "type": "DATE",
          "required": false,
          "definition": "Tanggal akhir tarif."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "Admin pembuat."
        }
      ]
    },
    {
      "name": "Products",
      "columns": [
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "ID produk."
        },
        {
          "name": "product_code",
          "type": "TEXT",
          "required": true,
          "definition": "Kode unik produk."
        },
        {
          "name": "product_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama produk di UI penjualan."
        },
        {
          "name": "default_selling_price",
          "type": "DECIMAL",
          "required": true,
          "definition": "Harga jual default; disalin ke baris penjualan."
        },
        {
          "name": "unit_label",
          "type": "TEXT",
          "required": true,
          "definition": "Satuan seperti pcs/bungkus."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Produk aktif."
        },
        {
          "name": "sort_order",
          "type": "INTEGER",
          "required": false,
          "definition": "Urutan di UI."
        },
        {
          "name": "category",
          "type": "TEXT",
          "required": false,
          "definition": "Kategori produk untuk filter katalog dan analisis."
        }
      ]
    },
    {
      "name": "Suppliers",
      "columns": [
        {
          "name": "supplier_id",
          "type": "ID",
          "required": true,
          "definition": "ID supplier/kontak."
        },
        {
          "name": "supplier_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama supplier atau kontak rujukan."
        },
        {
          "name": "phone",
          "type": "TEXT",
          "required": false,
          "definition": "Nomor kontak."
        },
        {
          "name": "address",
          "type": "TEXT",
          "required": false,
          "definition": "Alamat."
        },
        {
          "name": "supplier_type",
          "type": "ENUM",
          "required": true,
          "definition": "EXTERNAL atau OWNER_REFERENCE."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Status supplier."
        }
      ]
    },
    {
      "name": "ProductSupplierTerms",
      "columns": [
        {
          "name": "terms_id",
          "type": "ID",
          "required": true,
          "definition": "ID kesepakatan produk-supplier."
        },
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "FK Products."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": false,
          "definition": "FK Suppliers; boleh kosong bila tanpa kontak eksternal."
        },
        {
          "name": "procurement_type",
          "type": "ENUM",
          "required": true,
          "definition": "BUY_PUTUS atau TITIP_JUAL."
        },
        {
          "name": "capital_unit_cost",
          "type": "DECIMAL",
          "required": false,
          "definition": "Modal per unit untuk BUY_PUTUS."
        },
        {
          "name": "supplier_entitlement_per_unit",
          "type": "DECIMAL",
          "required": false,
          "definition": "Hak supplier per unit terjual untuk TITIP_JUAL."
        },
        {
          "name": "payment_responsible",
          "type": "ENUM",
          "required": true,
          "definition": "OWNER atau OUTLET; BUY_PUTUS harus OWNER."
        },
        {
          "name": "leftover_policy",
          "type": "ENUM",
          "required": true,
          "definition": "CARRY_ALLOWED atau EXPIRE_AT_CLOSE; ditetapkan admin."
        },
        {
          "name": "damage_at_outlet_responsible",
          "type": "ENUM",
          "required": true,
          "definition": "Untuk TITIP_JUAL: OUTLET."
        },
        {
          "name": "damage_before_acceptance_responsible",
          "type": "ENUM",
          "required": true,
          "definition": "Untuk TITIP_JUAL: SUPPLIER."
        },
        {
          "name": "valid_from",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal awal berlaku."
        },
        {
          "name": "valid_to",
          "type": "DATE",
          "required": false,
          "definition": "Tanggal akhir berlaku."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Hanya satu terms aktif untuk kombinasi dan tanggal yang sama."
        }
      ]
    },
    {
      "name": "OutletDays",
      "columns": [
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "ID sesi operasional."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "business_date",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal bisnis lokal outlet."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "OPEN, CLOSING, CLOSED."
        },
        {
          "name": "opening_wallet_amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Saldo awal fisik dompet."
        },
        {
          "name": "opened_by",
          "type": "ID",
          "required": true,
          "definition": "User pembuka."
        },
        {
          "name": "opened_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu buka."
        },
        {
          "name": "closed_by",
          "type": "ID",
          "required": false,
          "definition": "User penutup."
        },
        {
          "name": "closed_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu tutup."
        },
        {
          "name": "unique_outlet_date",
          "type": "TEXT",
          "required": true,
          "definition": "Kunci unik outlet_id + business_date."
        },
        {
          "name": "cash_expected_amount",
          "type": "INTEGER",
          "required": false,
          "definition": "Saldo tunai seharusnya saat tutup lapak berdasarkan ledger dan penjualan tunai hari tersebut."
        },
        {
          "name": "cash_actual_amount",
          "type": "INTEGER",
          "required": false,
          "definition": "Hasil hitung fisik dompet oleh karyawan."
        },
        {
          "name": "cash_difference_amount",
          "type": "INTEGER",
          "required": false,
          "definition": "Selisih uang fisik aktual dikurangi seharusnya."
        },
        {
          "name": "cash_difference_note",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan selisih kas yang dicatat karyawan."
        }
      ]
    },
    {
      "name": "StockReceipts",
      "columns": [
        {
          "name": "receipt_id",
          "type": "ID",
          "required": true,
          "definition": "ID sumber/penerimaan stok."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets; redundansi terkontrol untuk filter."
        },
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "FK Products."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": false,
          "definition": "Sumber supplier/contact."
        },
        {
          "name": "terms_id",
          "type": "ID",
          "required": true,
          "definition": "FK ProductSupplierTerms."
        },
        {
          "name": "procurement_type_snapshot",
          "type": "ENUM",
          "required": true,
          "definition": "Snapshot BUY_PUTUS/TITIP_JUAL."
        },
        {
          "name": "capital_unit_cost_snapshot",
          "type": "DECIMAL",
          "required": false,
          "definition": "Snapshot modal/unit saat diterima."
        },
        {
          "name": "supplier_entitlement_snapshot",
          "type": "DECIMAL",
          "required": false,
          "definition": "Snapshot hak supplier/unit."
        },
        {
          "name": "leftover_policy_snapshot",
          "type": "ENUM",
          "required": true,
          "definition": "Snapshot kebijakan sisa dari admin."
        },
        {
          "name": "qty_received",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah masuk."
        },
        {
          "name": "received_by",
          "type": "ID",
          "required": true,
          "definition": "Karyawan penerima."
        },
        {
          "name": "received_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp penerimaan."
        },
        {
          "name": "notes",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan penerimaan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        },
        {
          "name": "qty_planned",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah yang direncanakan sebelum penerimaan aktual."
        },
        {
          "name": "qty_damaged_before_acceptance",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah rusak sebelum diterima, tanggung jawab supplier."
        },
        {
          "name": "qty_rejected",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah ditolak sebelum diterima."
        },
        {
          "name": "discrepancy_reason",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan selisih jumlah rencana dengan penerimaan aktual."
        },
        {
          "name": "stock_plan_line_id",
          "type": "ID",
          "required": false,
          "definition": "Baris rencana stok sumber penerimaan bila berasal dari persiapan."
        }
      ]
    },
    {
      "name": "StockMovements",
      "columns": [
        {
          "name": "stock_movement_id",
          "type": "ID",
          "required": true,
          "definition": "ID pergerakan stok."
        },
        {
          "name": "receipt_id",
          "type": "ID",
          "required": true,
          "definition": "FK StockReceipts; setiap pergerakan terkait sumber."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays."
        },
        {
          "name": "movement_type",
          "type": "ENUM",
          "required": true,
          "definition": "RECEIPT, SOLD, DAMAGED, RETURN_TO_SUPPLIER, EXPIRED_LOSS, ADJUSTMENT, CARRY_FORWARD_EVENT."
        },
        {
          "name": "qty_delta",
          "type": "DECIMAL",
          "required": true,
          "definition": "Positif menambah, negatif mengurangi; CARRY_FORWARD_EVENT dapat 0."
        },
        {
          "name": "reference_type",
          "type": "TEXT",
          "required": false,
          "definition": "Jenis referensi dokumen terkait."
        },
        {
          "name": "reference_id",
          "type": "ID",
          "required": false,
          "definition": "ID referensi terkait."
        },
        {
          "name": "reason",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan wajib untuk adjustment/damage/loss."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        },
        {
          "name": "damage_stage",
          "type": "ENUM",
          "required": false,
          "definition": "Wajib bila movement_type=DAMAGED; BEFORE_ACCEPTANCE atau AT_OUTLET."
        },
        {
          "name": "responsible_party",
          "type": "ENUM",
          "required": false,
          "definition": "Wajib bila movement_type=DAMAGED; SUPPLIER, OUTLET_BUSINESS, atau OWNER sesuai jenis kerja sama dan lokasi kejadian."
        }
      ]
    },
    {
      "name": "DailySales",
      "columns": [
        {
          "name": "daily_sales_id",
          "type": "ID",
          "required": true,
          "definition": "ID header rekap."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays; satu header utama per hari/lapak."
        },
        {
          "name": "gross_sales_amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah total penjualan dari DailySalesLines."
        },
        {
          "name": "total_qty_sold",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah produk terjual."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "DRAFT atau SUBMITTED atau REVIEWED."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pembuat."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "DailySalesLines",
      "columns": [
        {
          "name": "sales_line_id",
          "type": "ID",
          "required": true,
          "definition": "ID baris produk terjual."
        },
        {
          "name": "daily_sales_id",
          "type": "ID",
          "required": true,
          "definition": "FK DailySales."
        },
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "FK Products; unik per daily_sales_id + product_id."
        },
        {
          "name": "qty_sold",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah terjual."
        },
        {
          "name": "unit_selling_price_snapshot",
          "type": "DECIMAL",
          "required": true,
          "definition": "Harga jual per unit pada saat penjualan."
        },
        {
          "name": "gross_sales_amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "qty_sold × unit price, setelah diskon bila kelak diaktifkan."
        },
        {
          "name": "notes",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan baris."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "SalesSourceAllocations",
      "columns": [
        {
          "name": "allocation_id",
          "type": "ID",
          "required": true,
          "definition": "ID alokasi penjualan ke stok sumber."
        },
        {
          "name": "sales_line_id",
          "type": "ID",
          "required": true,
          "definition": "FK DailySalesLines."
        },
        {
          "name": "receipt_id",
          "type": "ID",
          "required": true,
          "definition": "FK StockReceipts."
        },
        {
          "name": "allocated_qty",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah terjual dari sumber receipt ini."
        },
        {
          "name": "procurement_type_snapshot",
          "type": "ENUM",
          "required": true,
          "definition": "Snapshot procurement type sumber."
        },
        {
          "name": "capital_unit_cost_snapshot",
          "type": "DECIMAL",
          "required": false,
          "definition": "Snapshot cost Beli Putus."
        },
        {
          "name": "supplier_entitlement_snapshot",
          "type": "DECIMAL",
          "required": false,
          "definition": "Snapshot hak supplier Titip Jual."
        },
        {
          "name": "supplier_right_amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Hak supplier dari alokasi; 0 untuk BUY_PUTUS."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User yang melakukan alokasi."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "DailyPaymentBreakdown",
      "columns": [
        {
          "name": "payment_breakdown_id",
          "type": "ID",
          "required": true,
          "definition": "ID penerimaan harian per channel."
        },
        {
          "name": "daily_sales_id",
          "type": "ID",
          "required": true,
          "definition": "FK DailySales."
        },
        {
          "name": "channel",
          "type": "ENUM",
          "required": true,
          "definition": "CASH atau QRIS_TF."
        },
        {
          "name": "amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Nominal penerimaan pada channel."
        },
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": false,
          "definition": "FK MoneyLedger setelah diposting."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "DailyReports",
      "columns": [
        {
          "name": "daily_report_id",
          "type": "ID",
          "required": true,
          "definition": "ID laporan."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays."
        },
        {
          "name": "revision_no",
          "type": "INTEGER",
          "required": true,
          "definition": "Nomor revisi bertambah; jangan menimpa versi terkirim."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "DRAFT, SUBMITTED, REVIEWED, REJECTED, LOCKED."
        },
        {
          "name": "submitted_by",
          "type": "ID",
          "required": false,
          "definition": "User pengirim."
        },
        {
          "name": "submitted_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu kirim."
        },
        {
          "name": "reviewed_by",
          "type": "ID",
          "required": false,
          "definition": "Admin pemeriksa."
        },
        {
          "name": "reviewed_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu review."
        },
        {
          "name": "rejection_reason",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan dikembalikan."
        },
        {
          "name": "locked_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu dikunci."
        },
        {
          "name": "snapshot_json",
          "type": "JSON",
          "required": false,
          "definition": "Ringkasan angka pada saat submit/review untuk audit."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "SupplierPayablesLedger",
      "columns": [
        {
          "name": "payable_entry_id",
          "type": "ID",
          "required": true,
          "definition": "ID ledger hak supplier."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": true,
          "definition": "FK Suppliers."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "FK OutletDays."
        },
        {
          "name": "entry_type",
          "type": "ENUM",
          "required": true,
          "definition": "ACCRUAL, PAYMENT, ADJUSTMENT, REVERSAL."
        },
        {
          "name": "amount_signed",
          "type": "DECIMAL",
          "required": true,
          "definition": "ACCRUAL positif menambah utang; PAYMENT negatif mengurangi."
        },
        {
          "name": "allocation_id",
          "type": "ID",
          "required": false,
          "definition": "FK SalesSourceAllocations untuk accrual."
        },
        {
          "name": "supplier_payment_line_id",
          "type": "ID",
          "required": false,
          "definition": "FK SupplierPaymentLines untuk pembayaran."
        },
        {
          "name": "reference_id",
          "type": "ID",
          "required": false,
          "definition": "Referensi transaksi."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "SupplierPayments",
      "columns": [
        {
          "name": "supplier_payment_id",
          "type": "ID",
          "required": true,
          "definition": "ID pembayaran supplier."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": true,
          "definition": "FK Suppliers."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": false,
          "definition": "Outlet terkait bila dibayar dari dompet outlet."
        },
        {
          "name": "paid_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Tanggal/waktu pembayaran."
        },
        {
          "name": "payer_user_id",
          "type": "ID",
          "required": true,
          "definition": "Admin atau employee yang membayar."
        },
        {
          "name": "source_money_account_id",
          "type": "ID",
          "required": true,
          "definition": "Akun sumber dana."
        },
        {
          "name": "payment_method",
          "type": "ENUM",
          "required": true,
          "definition": "CASH atau TRANSFER."
        },
        {
          "name": "total_amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Total pembayaran."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan singkat."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "DRAFT, POSTED, VOIDED."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "SupplierPaymentLines",
      "columns": [
        {
          "name": "payment_line_id",
          "type": "ID",
          "required": true,
          "definition": "ID alokasi pembayaran."
        },
        {
          "name": "supplier_payment_id",
          "type": "ID",
          "required": true,
          "definition": "FK SupplierPayments."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "Hari/lapak asal kewajiban."
        },
        {
          "name": "amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Nominal dialokasikan ke utang."
        },
        {
          "name": "payable_entry_id",
          "type": "ID",
          "required": false,
          "definition": "Referensi ledger bila dialokasikan ke accrual tertentu."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "MoneyAccounts",
      "columns": [
        {
          "name": "money_account_id",
          "type": "ID",
          "required": true,
          "definition": "ID akun uang."
        },
        {
          "name": "account_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama akun."
        },
        {
          "name": "account_type",
          "type": "ENUM",
          "required": true,
          "definition": "OUTLET_WALLET, CENTRAL_CASH, BANK, QRIS_CLEARING."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": false,
          "definition": "Wajib untuk OUTLET_WALLET."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Status."
        }
      ]
    },
    {
      "name": "MoneyLedger",
      "columns": [
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": true,
          "definition": "ID transaksi uang."
        },
        {
          "name": "money_account_id",
          "type": "ID",
          "required": true,
          "definition": "FK MoneyAccounts."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "FK OutletDays."
        },
        {
          "name": "entry_type",
          "type": "ENUM",
          "required": true,
          "definition": "OPENING, CASH_SALE, QRIS_SALE, EXPENSE, SUPPLIER_PAYMENT, EMPLOYEE_PAYOUT, TRANSFER_IN, TRANSFER_OUT, CASH_HANDOVER, ADJUSTMENT, REVERSAL."
        },
        {
          "name": "direction",
          "type": "ENUM",
          "required": true,
          "definition": "IN atau OUT."
        },
        {
          "name": "amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Nominal positif; arah ditentukan direction."
        },
        {
          "name": "payment_method",
          "type": "ENUM",
          "required": false,
          "definition": "CASH atau TRANSFER."
        },
        {
          "name": "reference_type",
          "type": "TEXT",
          "required": false,
          "definition": "Jenis dokumen asal."
        },
        {
          "name": "reference_id",
          "type": "ID",
          "required": false,
          "definition": "ID dokumen asal."
        },
        {
          "name": "transfer_group_id",
          "type": "ID",
          "required": false,
          "definition": "Sama untuk dua sisi transfer."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "ExpenseCategories",
      "columns": [
        {
          "name": "expense_category_id",
          "type": "ID",
          "required": true,
          "definition": "ID kategori."
        },
        {
          "name": "category_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama kategori."
        },
        {
          "name": "is_active",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Status."
        }
      ]
    },
    {
      "name": "Expenses",
      "columns": [
        {
          "name": "expense_id",
          "type": "ID",
          "required": true,
          "definition": "ID pengeluaran."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays."
        },
        {
          "name": "expense_category_id",
          "type": "ID",
          "required": true,
          "definition": "FK ExpenseCategories."
        },
        {
          "name": "description",
          "type": "TEXT",
          "required": true,
          "definition": "Deskripsi."
        },
        {
          "name": "amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Nominal."
        },
        {
          "name": "paid_from_account_id",
          "type": "ID",
          "required": true,
          "definition": "FK MoneyAccounts; biasanya wallet outlet."
        },
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": true,
          "definition": "FK MoneyLedger; satu kali efek kas."
        },
        {
          "name": "recorded_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "recorded_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "approval_status",
          "type": "ENUM",
          "required": true,
          "definition": "NOT_REQUIRED, PENDING, APPROVED, REJECTED."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "EmployeeEarningsLedger",
      "columns": [
        {
          "name": "earning_entry_id",
          "type": "ID",
          "required": true,
          "definition": "ID ledger hak karyawan."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "FK Employees."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "Hari kerja asal."
        },
        {
          "name": "entry_type",
          "type": "ENUM",
          "required": true,
          "definition": "SALARY_FULL, SALARY_HALF, ALLOWANCE, BONUS, ADJUSTMENT, CASH_ADVANCE, WITHDRAWAL, REVERSAL."
        },
        {
          "name": "amount_signed",
          "type": "DECIMAL",
          "required": true,
          "definition": "Pendapatan positif; kasbon/penarikan negatif."
        },
        {
          "name": "description",
          "type": "TEXT",
          "required": false,
          "definition": "Keterangan."
        },
        {
          "name": "reference_id",
          "type": "ID",
          "required": false,
          "definition": "ID report/payout/approval."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "Admin atau sistem."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "EmployeePayouts",
      "columns": [
        {
          "name": "payout_id",
          "type": "ID",
          "required": true,
          "definition": "ID pembayaran ke karyawan."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "FK Employees."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "Hari asal bila relevan."
        },
        {
          "name": "payout_type",
          "type": "ENUM",
          "required": true,
          "definition": "CASH_ADVANCE atau WITHDRAWAL."
        },
        {
          "name": "amount",
          "type": "DECIMAL",
          "required": true,
          "definition": "Nominal positif."
        },
        {
          "name": "paid_from_account_id",
          "type": "ID",
          "required": true,
          "definition": "Akun sumber uang."
        },
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": true,
          "definition": "FK MoneyLedger."
        },
        {
          "name": "earning_entry_id",
          "type": "ID",
          "required": true,
          "definition": "FK EmployeeEarningsLedger."
        },
        {
          "name": "paid_by",
          "type": "ID",
          "required": true,
          "definition": "User pembayar."
        },
        {
          "name": "paid_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "CustomerOrders",
      "columns": [
        {
          "name": "order_id",
          "type": "ID",
          "required": true,
          "definition": "ID pesanan."
        },
        {
          "name": "order_code",
          "type": "TEXT",
          "required": true,
          "definition": "Kode pesanan terlihat pelanggan."
        },
        {
          "name": "customer_name",
          "type": "TEXT",
          "required": true,
          "definition": "Nama pelanggan."
        },
        {
          "name": "customer_phone",
          "type": "TEXT",
          "required": false,
          "definition": "Nomor WA/telepon."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": false,
          "definition": "Outlet penanggung jawab."
        },
        {
          "name": "provision_source",
          "type": "ENUM",
          "required": true,
          "definition": "OUTLET_STOCK, OWNER_SUPPLIED, MIXED."
        },
        {
          "name": "fulfillment_method",
          "type": "ENUM",
          "required": true,
          "definition": "PICKUP atau DELIVERY."
        },
        {
          "name": "delivery_address",
          "type": "TEXT",
          "required": false,
          "definition": "Alamat bila delivery."
        },
        {
          "name": "requested_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu pesanan masuk."
        },
        {
          "name": "due_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu dibutuhkan."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "INCOMING, CONFIRMED, PREPARATION, READY, COMPLETED, CANCEL_REQUESTED, CANCELLED."
        },
        {
          "name": "payment_status",
          "type": "ENUM",
          "required": true,
          "definition": "UNPAID, DP_PAID, PAID, REFUNDED."
        },
        {
          "name": "cancel_supplier_confirmation",
          "type": "BOOLEAN",
          "required": true,
          "definition": "Apakah pembatalan menunggu konfirmasi supplier."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        },
        {
          "name": "supplier_production_status",
          "type": "TEXT",
          "required": false,
          "definition": "Status apakah supplier sudah mulai/membuat pesanan."
        },
        {
          "name": "cancellation_reason",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan pembatalan yang dicatat."
        },
        {
          "name": "cancelled_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu pembatalan setelah syaratnya terpenuhi."
        },
        {
          "name": "total_amount",
          "type": "INTEGER",
          "required": false,
          "definition": "Total nilai pesanan berdasarkan snapshot harga produk."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": false,
          "definition": "Hari operasional lapak ketika pesanan dibuat."
        }
      ]
    },
    {
      "name": "CustomerOrderLines",
      "columns": [
        {
          "name": "order_line_id",
          "type": "ID",
          "required": true,
          "definition": "ID baris pesanan."
        },
        {
          "name": "order_id",
          "type": "ID",
          "required": true,
          "definition": "FK CustomerOrders."
        },
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "FK Products."
        },
        {
          "name": "qty",
          "type": "DECIMAL",
          "required": true,
          "definition": "Jumlah pesanan."
        },
        {
          "name": "unit_price_snapshot",
          "type": "DECIMAL",
          "required": true,
          "definition": "Harga saat order."
        },
        {
          "name": "line_total",
          "type": "DECIMAL",
          "required": true,
          "definition": "Total baris."
        },
        {
          "name": "fulfillment_source",
          "type": "ENUM",
          "required": true,
          "definition": "OUTLET_STOCK atau OWNER_SUPPLIED."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": false,
          "definition": "Supplier terkait bila diperlukan."
        },
        {
          "name": "terms_id",
          "type": "ID",
          "required": false,
          "definition": "Kesepakatan sumber bila diketahui."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        },
        {
          "name": "stock_receipt_id",
          "type": "ID",
          "required": false,
          "definition": "Sumber stok lapak yang direservasi untuk pesanan."
        },
        {
          "name": "qty_reserved",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah stok yang direservasi dari sumber tersebut."
        }
      ]
    },
    {
      "name": "OrderEvents",
      "columns": [
        {
          "name": "order_event_id",
          "type": "ID",
          "required": true,
          "definition": "ID event."
        },
        {
          "name": "order_id",
          "type": "ID",
          "required": true,
          "definition": "FK CustomerOrders."
        },
        {
          "name": "event_type",
          "type": "ENUM",
          "required": true,
          "definition": "STATUS_CHANGED, SUPPLIER_CONFIRMED, SUPPLIER_STARTED, CANCEL_REQUESTED, CANCEL_APPROVED, READY, COMPLETED, NOTE."
        },
        {
          "name": "old_value",
          "type": "TEXT",
          "required": false,
          "definition": "Nilai/status sebelumnya."
        },
        {
          "name": "new_value",
          "type": "TEXT",
          "required": false,
          "definition": "Nilai/status baru."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan atau hasil konfirmasi."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "User pencatat."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID operasi dari frontend; dipakai menghubungkan seluruh baris yang ditulis oleh satu operasi dan mencegah duplikasi saat retry."
        }
      ]
    },
    {
      "name": "AuditLog",
      "columns": [
        {
          "name": "audit_id",
          "type": "ID",
          "required": true,
          "definition": "ID audit."
        },
        {
          "name": "actor_user_id",
          "type": "ID",
          "required": false,
          "definition": "User pelaku."
        },
        {
          "name": "action",
          "type": "TEXT",
          "required": true,
          "definition": "Aksi yang dilakukan."
        },
        {
          "name": "entity_type",
          "type": "TEXT",
          "required": true,
          "definition": "Jenis data."
        },
        {
          "name": "entity_id",
          "type": "ID",
          "required": false,
          "definition": "ID data."
        },
        {
          "name": "before_json",
          "type": "JSON",
          "required": false,
          "definition": "Nilai sebelum perubahan jika relevan."
        },
        {
          "name": "after_json",
          "type": "JSON",
          "required": false,
          "definition": "Nilai sesudah perubahan jika relevan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": false,
          "definition": "Request ID."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        }
      ]
    },
    {
      "name": "RequestIdempotency",
      "columns": [
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "UUID unik dari client untuk satu aksi mutasi."
        },
        {
          "name": "user_id",
          "type": "ID",
          "required": true,
          "definition": "Pemilik request."
        },
        {
          "name": "action",
          "type": "TEXT",
          "required": true,
          "definition": "Nama operasi/API."
        },
        {
          "name": "payload_hash",
          "type": "TEXT",
          "required": true,
          "definition": "Hash payload untuk mendeteksi request_id dipakai ulang dengan isi berbeda."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "PROCESSING, SUCCESS, FAILED."
        },
        {
          "name": "result_json",
          "type": "JSON",
          "required": false,
          "definition": "Hasil operasi untuk replay aman."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp."
        },
        {
          "name": "completed_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Timestamp selesai."
        }
      ]
    },
    {
      "name": "UserSessions",
      "columns": [
        {
          "name": "session_id",
          "type": "ID",
          "required": true,
          "definition": "ID sesi."
        },
        {
          "name": "user_id",
          "type": "ID",
          "required": true,
          "definition": "FK Users."
        },
        {
          "name": "token_hash",
          "type": "TEXT",
          "required": true,
          "definition": "Hash token; token mentah tidak disimpan."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu dibuat."
        },
        {
          "name": "expires_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu kedaluwarsa."
        },
        {
          "name": "last_seen_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Terakhir digunakan."
        },
        {
          "name": "revoked_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Jika dicabut."
        },
        {
          "name": "device_label",
          "type": "TEXT",
          "required": false,
          "definition": "Label perangkat."
        }
      ]
    },
    {
      "name": "Attendances",
      "columns": [
        {
          "name": "attendance_id",
          "type": "ID",
          "required": true,
          "definition": "ID absensi unik."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "FK Employees."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "FK Outlets."
        },
        {
          "name": "outlet_day_id",
          "type": "ID",
          "required": true,
          "definition": "FK OutletDays."
        },
        {
          "name": "business_date",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal kerja lokal outlet."
        },
        {
          "name": "shift_type",
          "type": "ENUM",
          "required": true,
          "definition": "FULL atau HALF."
        },
        {
          "name": "clock_in_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Timestamp server saat masuk."
        },
        {
          "name": "clock_out_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Timestamp server saat selesai."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "OPEN atau COMPLETED."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan absensi."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID operasi idempoten saat absensi masuk."
        }
      ]
    },
    {
      "name": "CashAdvanceRequests",
      "columns": [
        {
          "name": "advance_request_id",
          "type": "ID",
          "required": true,
          "definition": "ID permintaan kasbon."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "Karyawan pemohon."
        },
        {
          "name": "amount_requested",
          "type": "INTEGER",
          "required": true,
          "definition": "Nominal yang diminta dalam rupiah."
        },
        {
          "name": "amount_approved",
          "type": "INTEGER",
          "required": false,
          "definition": "Nominal yang disetujui Admin."
        },
        {
          "name": "need_date",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal kebutuhan kasbon."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Alasan atau catatan."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "PENDING, APPROVED, REJECTED, DISBURSED."
        },
        {
          "name": "decided_by",
          "type": "ID",
          "required": false,
          "definition": "Admin pemutus."
        },
        {
          "name": "decided_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu keputusan."
        },
        {
          "name": "paid_from_account_id",
          "type": "ID",
          "required": false,
          "definition": "Akun uang sumber pencairan."
        },
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": false,
          "definition": "FK MoneyLedger saat dicairkan."
        },
        {
          "name": "disbursed_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu pencairan."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu pengajuan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID operasi idempoten."
        }
      ]
    },
    {
      "name": "EmployeePayoutRequests",
      "columns": [
        {
          "name": "payout_request_id",
          "type": "ID",
          "required": true,
          "definition": "ID permintaan penarikan penghasilan."
        },
        {
          "name": "employee_id",
          "type": "ID",
          "required": true,
          "definition": "Karyawan pemohon."
        },
        {
          "name": "amount_requested",
          "type": "INTEGER",
          "required": true,
          "definition": "Nominal penarikan dalam rupiah."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan pemohon."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "PENDING, PAID, REJECTED."
        },
        {
          "name": "requested_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu permintaan."
        },
        {
          "name": "decided_by",
          "type": "ID",
          "required": false,
          "definition": "Admin pemroses."
        },
        {
          "name": "decided_at",
          "type": "DATETIME",
          "required": false,
          "definition": "Waktu pemrosesan."
        },
        {
          "name": "payout_id",
          "type": "ID",
          "required": false,
          "definition": "FK EmployeePayouts setelah dibayar."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu pencatatan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID operasi idempoten."
        }
      ]
    },
    {
      "name": "StockPlans",
      "columns": [
        {
          "name": "stock_plan_id",
          "type": "ID",
          "required": true,
          "definition": "ID persiapan stok."
        },
        {
          "name": "outlet_id",
          "type": "ID",
          "required": true,
          "definition": "Lapak tujuan."
        },
        {
          "name": "business_date",
          "type": "DATE",
          "required": true,
          "definition": "Tanggal operasional."
        },
        {
          "name": "status",
          "type": "ENUM",
          "required": true,
          "definition": "DRAFT atau LOCKED."
        },
        {
          "name": "created_by",
          "type": "ID",
          "required": true,
          "definition": "Pembuat daftar persiapan."
        },
        {
          "name": "created_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu pembuatan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID permintaan idempoten."
        }
      ]
    },
    {
      "name": "StockPlanLines",
      "columns": [
        {
          "name": "plan_line_id",
          "type": "ID",
          "required": true,
          "definition": "ID baris rencana stok."
        },
        {
          "name": "stock_plan_id",
          "type": "ID",
          "required": true,
          "definition": "FK StockPlans."
        },
        {
          "name": "product_id",
          "type": "ID",
          "required": true,
          "definition": "Produk master."
        },
        {
          "name": "supplier_id",
          "type": "ID",
          "required": false,
          "definition": "Supplier atau pemasok asal."
        },
        {
          "name": "terms_id",
          "type": "ID",
          "required": true,
          "definition": "Kesepakatan produk-supplier."
        },
        {
          "name": "qty_planned",
          "type": "INTEGER",
          "required": true,
          "definition": "Jumlah rencana."
        },
        {
          "name": "notes",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan persiapan."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID permintaan idempoten."
        },
        {
          "name": "qty_received",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah aktual yang telah diterima untuk baris persiapan ini."
        },
        {
          "name": "qty_damaged_before_acceptance",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah kumulatif rusak sebelum diterima."
        },
        {
          "name": "qty_rejected",
          "type": "INTEGER",
          "required": false,
          "definition": "Jumlah kumulatif ditolak sebelum diterima."
        }
      ]
    },
    {
      "name": "CustomerOrderPayments",
      "columns": [
        {
          "name": "payment_id",
          "type": "ID",
          "required": true,
          "definition": "ID pembayaran pesanan."
        },
        {
          "name": "order_id",
          "type": "ID",
          "required": true,
          "definition": "FK CustomerOrders."
        },
        {
          "name": "payment_type",
          "type": "ENUM",
          "required": true,
          "definition": "DP, SETTLEMENT, REFUND, ADJUSTMENT."
        },
        {
          "name": "channel",
          "type": "ENUM",
          "required": true,
          "definition": "CASH, QRIS_TF, TRANSFER."
        },
        {
          "name": "amount_signed",
          "type": "INTEGER",
          "required": true,
          "definition": "Nominal; refund bernilai negatif."
        },
        {
          "name": "received_into_account_id",
          "type": "ID",
          "required": false,
          "definition": "Akun uang penerima."
        },
        {
          "name": "money_entry_id",
          "type": "ID",
          "required": false,
          "definition": "FK MoneyLedger."
        },
        {
          "name": "paid_at",
          "type": "DATETIME",
          "required": true,
          "definition": "Waktu pembayaran."
        },
        {
          "name": "note",
          "type": "TEXT",
          "required": false,
          "definition": "Catatan."
        },
        {
          "name": "recorded_by",
          "type": "ID",
          "required": true,
          "definition": "Pengguna pencatat."
        },
        {
          "name": "request_id",
          "type": "TEXT",
          "required": true,
          "definition": "ID idempoten."
        }
      ]
    }
  ]
};
