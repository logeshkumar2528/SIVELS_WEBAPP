import axiosInstance from '../axiosInstance';

const BASE_ENDPOINT = '/FieldVerificationFieldMaster';

export const getFieldVerificationFields = async (params = {}) => {
  const response = await axiosInstance.get(BASE_ENDPOINT, { params });
  return response.data;
};

export const getFieldVerificationFieldById = async (id) => {
  const response = await axiosInstance.get(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};

export const createFieldVerificationField = async (data) => {
  const response = await axiosInstance.post(BASE_ENDPOINT, data);
  return response.data;
};

export const updateFieldVerificationField = async (id, data) => {
  const response = await axiosInstance.put(`${BASE_ENDPOINT}/${id}`, data);
  return response.data;
};

export const deleteFieldVerificationField = async (id) => {
  const response = await axiosInstance.delete(`${BASE_ENDPOINT}/${id}`);
  return response.data;
};
