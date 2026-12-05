import axiosInstance from '../axiosInstance';

/**
 * @typedef {Object} ChargeTypeMaster
 * @property {number} [chargeTypeId]
 * @property {string} chargeTypeCode
 * @property {string} chargeTypeName
 * @property {boolean|number} isActive
 * @property {number} [createdBy]
 * @property {string} [createdAt]
 * @property {number} [modifiedBy]
 * @property {string} [modifiedAt]
 */

export const getChargeTypes = async (params = {}) => {
  const response = await axiosInstance.get('/ChargeTypeMaster', { params });
  return response.data;
};

export const getChargeTypeById = async (id) => {
  const response = await axiosInstance.get(`/ChargeTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};

export const createChargeType = async (data) => {
  const response = await axiosInstance.post('/ChargeTypeMaster', data);
  return response.data;
};

export const updateChargeType = async (id, data) => {
  const response = await axiosInstance.put(`/ChargeTypeMaster/${encodeURIComponent(id)}`, data);
  return response.data;
};

export const deleteChargeType = async (id) => {
  const response = await axiosInstance.delete(`/ChargeTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};
